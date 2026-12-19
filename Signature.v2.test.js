const StellarSdk = require('stellar-sdk');
const {
  PAYLOAD_VERSION_V2,
  MAX_SIGNATURE_VALIDITY_SECS,
  buildSignedPayloadV2,
  verifySignatureV2,
} = require('./Signature');

const PASSPHRASE = 'Test SDF Network ; September 2015';
const CONTRACT_ID = 'CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM';
const NOW = 1800000000;

const senderKeypair = StellarSdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1));
const recipientKeypair = StellarSdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32, 2));
const TOKEN = StellarSdk.Asset.native().contractId(PASSPHRASE);

const VECTOR_PAYLOAD =
  '4f4d4e495041592d7632cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd47200000012000000017cc336bf4b3e72bfc0a058b8315cd3f6c9854b5c4bdfff36522e6e51083113b90000000e0000000c7265712d766563746f722d310000001200000000000000008a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c0000001200000000000000008139770ea87d175f56a35466c34c7ecccb8d8a91b4ee37a25df60f5b8fc9b3940000001200000001d7928b72c2703ccfeaf7eb9ff4ef4d504a55a8b979fc9b450ea2c842b4d1ce6100000000000000000000000000bc614e000000000000002a000000006b49d458';

function fields(overrides = {}) {
  return {
    networkPassphrase: PASSPHRASE,
    contractId: CONTRACT_ID,
    requestId: 'req-vector-1',
    from: senderKeypair.publicKey(),
    to: recipientKeypair.publicKey(),
    token: TOKEN,
    amount: '1.2345678',
    nonce: 42,
    expiresAt: 1800000600,
    ...overrides,
  };
}

function signed(overrides = {}) {
  const payload = buildSignedPayloadV2(fields(overrides));
  return Buffer.from(senderKeypair.sign(payload)).toString('base64');
}

function verify(overrides = {}, signature = signed(), extra = {}) {
  return verifySignatureV2({
    ...fields(overrides),
    signature,
    publicKey: senderKeypair.publicKey(),
    nowSeconds: NOW,
    ...extra,
  });
}

describe('buildSignedPayloadV2', () => {
  test('produces the exact bytes the contract builds', () => {
    expect(buildSignedPayloadV2(fields()).toString('hex')).toBe(VECTOR_PAYLOAD);
  });

  test('starts with the version tag', () => {
    expect(PAYLOAD_VERSION_V2).toBe('OMNIPAY-v2');
    expect(buildSignedPayloadV2(fields()).subarray(0, 10).toString('utf8')).toBe('OMNIPAY-v2');
  });

  test('is stable for the same input', () => {
    expect(buildSignedPayloadV2(fields()).equals(buildSignedPayloadV2(fields()))).toBe(true);
  });

  test.each([
    ['requestId', { requestId: 'req-vector-2' }],
    ['amount', { amount: '1.2345679' }],
    ['nonce', { nonce: 43 }],
    ['expiresAt', { expiresAt: 1800000601 }],
    ['to', { to: senderKeypair.publicKey() }],
    ['from', { from: recipientKeypair.publicKey() }],
    ['contractId', { contractId: StellarSdk.Asset.native().contractId(PASSPHRASE) }],
    ['network', { networkPassphrase: 'Public Global Stellar Network ; September 2015' }],
  ])('changes when %s changes', (_name, change) => {
    expect(buildSignedPayloadV2(fields(change)).equals(buildSignedPayloadV2(fields()))).toBe(false);
  });

  test('accepts the nonce as a number, a numeric string or a bigint', () => {
    const asNumber = buildSignedPayloadV2(fields({ nonce: 42 }));
    expect(buildSignedPayloadV2(fields({ nonce: '42' })).equals(asNumber)).toBe(true);
    expect(buildSignedPayloadV2(fields({ nonce: 42n })).equals(asNumber)).toBe(true);
  });

  test('accepts a 64-bit nonce', () => {
    expect(() => buildSignedPayloadV2(fields({ nonce: '18446744073709551615' }))).not.toThrow();
    expect(() => buildSignedPayloadV2(fields({ nonce: '18446744073709551616' }))).toThrow('invalid-nonce');
  });

  test.each([
    ['zero amount', { amount: 0 }, 'invalid-amount'],
    ['negative amount', { amount: -1 }, 'invalid-amount'],
    ['non numeric amount', { amount: 'abc' }, 'invalid-amount'],
    ['missing amount', { amount: undefined }, 'invalid-amount'],
    ['infinite amount', { amount: Infinity }, 'invalid-amount'],
    ['absurdly large amount', { amount: 1e21 }, 'invalid-amount'],
    ['negative nonce', { nonce: -1 }, 'invalid-nonce'],
    ['fractional nonce', { nonce: 1.5 }, 'invalid-nonce'],
    ['text nonce', { nonce: 'abc' }, 'invalid-nonce'],
    ['missing expiry', { expiresAt: undefined }, 'invalid-expiry'],
    ['missing request id', { requestId: '' }, 'missing-request-id'],
    ['missing network', { networkPassphrase: '' }, 'missing-network-passphrase'],
  ])('rejects %s', (_name, change, reason) => {
    expect(() => buildSignedPayloadV2(fields(change))).toThrow(reason);
  });

  test('rejects an invalid address', () => {
    expect(() => buildSignedPayloadV2(fields({ to: 'not-an-address' }))).toThrow();
  });
});

describe('verifySignatureV2', () => {
  test('accepts a valid signature', () => {
    expect(verify()).toEqual({ ok: true });
  });

  test.each([
    ['amount', { amount: '9.0000000' }],
    ['recipient', { to: senderKeypair.publicKey() }],
    ['request id', { requestId: 'req-other' }],
    ['nonce', { nonce: 7 }],
    ['expiry', { expiresAt: 1800000700 }],
    ['contract', { contractId: TOKEN }],
    ['network', { networkPassphrase: 'Public Global Stellar Network ; September 2015' }],
  ])('rejects a tampered %s', (_name, change) => {
    expect(verify(change, signed())).toEqual({ ok: false, reason: 'signature-mismatch' });
  });

  test('rejects a signature from another key', () => {
    const stranger = StellarSdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9));
    const signature = Buffer.from(stranger.sign(buildSignedPayloadV2(fields()))).toString('base64');
    expect(verify({}, signature)).toEqual({ ok: false, reason: 'signature-mismatch' });
  });

  test('rejects an expired signature', () => {
    expect(verify({ expiresAt: NOW - 1 }, signed({ expiresAt: NOW - 1 }))).toEqual({ ok: false, reason: 'expired' });
  });

  test('accepts a signature that expires right now', () => {
    expect(verify({ expiresAt: NOW }, signed({ expiresAt: NOW }))).toEqual({ ok: true });
  });

  test('rejects an expiry too far ahead', () => {
    const far = NOW + MAX_SIGNATURE_VALIDITY_SECS + 1;
    expect(verify({ expiresAt: far }, signed({ expiresAt: far }))).toEqual({ ok: false, reason: 'expiry-too-far' });
  });

  test('accepts an expiry at the maximum', () => {
    const limit = NOW + MAX_SIGNATURE_VALIDITY_SECS;
    expect(verify({ expiresAt: limit }, signed({ expiresAt: limit }))).toEqual({ ok: true });
  });

  test('rejects a malformed signature', () => {
    expect(verify({}, Buffer.alloc(10).toString('base64'))).toEqual({ ok: false, reason: 'malformed-signature' });
  });

  test('rejects a missing signature or key', () => {
    expect(verify({}, '')).toEqual({ ok: false, reason: 'missing-signature-or-key' });
    expect(verify({}, signed(), { publicKey: '' })).toEqual({ ok: false, reason: 'missing-signature-or-key' });
  });

  test('rejects an invalid public key', () => {
    expect(verify({}, signed(), { publicKey: 'GBAD' })).toEqual({ ok: false, reason: 'invalid-public-key' });
  });

  test('reports an invalid nonce instead of throwing', () => {
    expect(verify({ nonce: -1 })).toEqual({ ok: false, reason: 'invalid-nonce' });
  });

  test('uses the real clock when no time is given', () => {
    const expiresAt = Math.floor(Date.now() / 1000) + 600;
    const signature = signed({ expiresAt });
    const result = verifySignatureV2({
      ...fields({ expiresAt }),
      signature,
      publicKey: senderKeypair.publicKey(),
    });
    expect(result).toEqual({ ok: true });
  });
});
