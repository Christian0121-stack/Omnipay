const crypto = require('crypto');
const StellarSdk = require('stellar-sdk');

const configuredSkewMs = parseInt(process.env.SIGNATURE_MAX_SKEW_MS, 10);
const SIGNATURE_MAX_SKEW_MS = configuredSkewMs > 0 ? configuredSkewMs : 5 * 60 * 1000;
const PAYLOAD_VERSION = 'OMNIPAY-v1';
const FIELD_DELIMITER = '|';

function hasDelimiter(value) {
  return String(value).includes(FIELD_DELIMITER);
}

function buildSignedPayloadString({ senderId, recipientId, amount, timestamp, nonce, requestId }) {
  const amt = Number(amount).toFixed(7);
  return [PAYLOAD_VERSION, senderId, recipientId, amt, timestamp, nonce, requestId].join(FIELD_DELIMITER);
}

function isValidSigningKey(key) {
  return typeof key === 'string' && StellarSdk.StrKey.isValidEd25519PublicKey(key.trim());
}

function verifySignature({ senderId, recipientId, amount, timestamp, nonce, requestId, signature, senderPublicKey }) {
  if (!senderPublicKey || !signature) return { ok: false, reason: 'missing-signature-or-key' };
  if (!senderId || !recipientId) return { ok: false, reason: 'missing-sender-or-recipient' };
  if (!nonce || !requestId) return { ok: false, reason: 'missing-nonce-or-requestid' };
  if ([senderId, recipientId, nonce, requestId, timestamp].some(hasDelimiter)) {
    return { ok: false, reason: 'invalid-field-format' };
  }
  if (!Number.isFinite(Number(amount))) return { ok: false, reason: 'invalid-amount' };

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: 'invalid-timestamp' };
  if (Math.abs(Date.now() - ts) > SIGNATURE_MAX_SKEW_MS) {
    return { ok: false, reason: 'timestamp-out-of-window' };
  }

  let keypair;
  try {
    keypair = StellarSdk.Keypair.fromPublicKey(String(senderPublicKey).trim());
  } catch (err) {
    return { ok: false, reason: 'invalid-public-key' };
  }

  const sigBuf = Buffer.from(String(signature), 'base64');
  if (sigBuf.length !== 64) return { ok: false, reason: 'malformed-signature' };

  const message = buildSignedPayloadString({ senderId, recipientId, amount, timestamp, nonce, requestId });

  let valid = false;
  try {
    valid = keypair.verify(Buffer.from(message, 'utf8'), sigBuf);
  } catch (err) {
    valid = false;
  }
  return valid ? { ok: true } : { ok: false, reason: 'signature-mismatch' };
}

const PAYLOAD_VERSION_V2 = 'OMNIPAY-v2';
const MAX_SIGNATURE_VALIDITY_SECS = 86400;
const U64_MAX = (1n << 64n) - 1n;
const I128_MAX = (1n << 127n) - 1n;

function toStroops(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value) || Math.abs(value) >= 1e15) return null;
  const [whole, fraction] = value.toFixed(7).split('.');
  return BigInt(whole + fraction);
}

function toU64(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  return null;
}

function u64Bytes(value) {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(value);
  return out;
}

function i128Bytes(value) {
  const out = Buffer.alloc(16);
  out.writeBigUInt64BE(value >> 64n, 0);
  out.writeBigUInt64BE(value & U64_MAX, 8);
  return out;
}

function addressXdr(address) {
  return new StellarSdk.Address(String(address)).toScVal().toXDR();
}

function buildSignedPayloadV2({ networkPassphrase, contractId, requestId, from, to, token, amount, nonce, expiresAt }) {
  if (!networkPassphrase) throw new Error('missing-network-passphrase');
  if (!requestId || typeof requestId !== 'string') throw new Error('missing-request-id');
  const stroops = toStroops(amount);
  if (stroops === null || stroops <= 0n || stroops > I128_MAX) throw new Error('invalid-amount');
  const nonceValue = toU64(nonce);
  if (nonceValue === null || nonceValue < 0n || nonceValue > U64_MAX) throw new Error('invalid-nonce');
  const expiryValue = toU64(expiresAt);
  if (expiryValue === null || expiryValue < 0n || expiryValue > U64_MAX) throw new Error('invalid-expiry');

  return Buffer.concat([
    Buffer.from(PAYLOAD_VERSION_V2, 'utf8'),
    crypto.createHash('sha256').update(String(networkPassphrase), 'utf8').digest(),
    addressXdr(contractId),
    StellarSdk.xdr.ScVal.scvString(requestId).toXDR(),
    addressXdr(from),
    addressXdr(to),
    addressXdr(token),
    i128Bytes(stroops),
    u64Bytes(nonceValue),
    u64Bytes(expiryValue),
  ]);
}

function verifySignatureV2({ signature, publicKey, nowSeconds, ...fields }) {
  if (!publicKey || !signature) return { ok: false, reason: 'missing-signature-or-key' };
  if (!fields.requestId || !fields.from || !fields.to) return { ok: false, reason: 'missing-field' };

  const expiryValue = toU64(fields.expiresAt);
  if (expiryValue === null) return { ok: false, reason: 'invalid-expiry' };
  const now = BigInt(Number.isFinite(Number(nowSeconds)) && nowSeconds !== undefined ? Math.floor(Number(nowSeconds)) : Math.floor(Date.now() / 1000));
  if (expiryValue < now) return { ok: false, reason: 'expired' };
  if (expiryValue - now > BigInt(MAX_SIGNATURE_VALIDITY_SECS)) return { ok: false, reason: 'expiry-too-far' };

  let keypair;
  try {
    keypair = StellarSdk.Keypair.fromPublicKey(String(publicKey).trim());
  } catch (err) {
    return { ok: false, reason: 'invalid-public-key' };
  }

  const sigBuf = Buffer.from(String(signature), 'base64');
  if (sigBuf.length !== 64) return { ok: false, reason: 'malformed-signature' };

  let message;
  try {
    message = buildSignedPayloadV2(fields);
  } catch (err) {
    return { ok: false, reason: err.message };
  }

  let valid = false;
  try {
    valid = keypair.verify(message, sigBuf);
  } catch (err) {
    valid = false;
  }
  return valid ? { ok: true } : { ok: false, reason: 'signature-mismatch' };
}

module.exports = {
  SIGNATURE_MAX_SKEW_MS,
  PAYLOAD_VERSION,
  buildSignedPayloadString,
  isValidSigningKey,
  verifySignature,
  PAYLOAD_VERSION_V2,
  MAX_SIGNATURE_VALIDITY_SECS,
  buildSignedPayloadV2,
  verifySignatureV2,
};