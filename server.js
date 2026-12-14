const path = require('path');
const fs = require('fs');
require('dotenv').config();

const REQUIRED_ENV_VARS = ['FIREBASE_PROJECT_ID', 'STELLAR_HORIZON_URL'];
const missingEnvVars = REQUIRED_ENV_VARS.filter((key) => !process.env[key] || !String(process.env[key]).trim());
if (missingEnvVars.length > 0) {
  console.error(
    `[startup] Missing required environment variable(s): ${missingEnvVars.join(', ')}. ` +
      'Copy .env.example to .env and fill in the missing value(s) before starting the server.'
  );
  process.exit(1);
}

const express = require('express');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const helmet = require('helmet');
const cors = require('cors');
const axios = require('axios');
const crypto = require('crypto');
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const StellarSdk = require('stellar-sdk');
let nodemailer = null;
try {
  nodemailer = require('nodemailer');
} catch (_) {
  nodemailer = null;
}

const COLOR_ENABLED = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code, text) => (COLOR_ENABLED ? `\x1b[${code}m${text}\x1b[0m` : text);
const LOG_LEVELS = {
  info: { label: 'INFO', code: '36' },
  ok: { label: ' OK ', code: '32' },
  warn: { label: 'WARN', code: '33' },
  error: { label: 'FAIL', code: '31' },
};

function log(level, tag, message) {
  const meta = LOG_LEVELS[level] || LOG_LEVELS.info;
  const time = new Date().toLocaleTimeString('en-GB', { hour12: false });
  const line = `${paint('90', time)} ${paint(meta.code, meta.label)} ${paint('35', `[${tag}]`)} ${message}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

const PORT = process.env.PORT || 3000;
const GATEWAY_MODE = (process.env.SMS_GATEWAY_USE || 'local').toLowerCase();
const USE_CLOUD_GATEWAY = GATEWAY_MODE === 'cloud' || GATEWAY_MODE === 'public';

const DEFAULT_CLOUD_GATEWAY_URL = 'https://api.sms-gate.app/3rdparty/v1';
const configuredGatewayUrl = USE_CLOUD_GATEWAY
  ? process.env.SMS_GATEWAY_PUBLIC_URL || DEFAULT_CLOUD_GATEWAY_URL
  : process.env.SMS_GATEWAY_LOCAL_URL;
const GATEWAY_BASE_URL = configuredGatewayUrl
  ? configuredGatewayUrl.trim().replace(/\/+$/, '')
  : '';
const GATEWAY_MESSAGE_PATH = USE_CLOUD_GATEWAY ? '/messages' : '/message';
const GATEWAY_USER = process.env.SMS_GATEWAY_USERNAME;
const GATEWAY_PASS = process.env.SMS_GATEWAY_PASSWORD;
const GATEWAY_WEBHOOK_SECRET = process.env.SMS_GATEWAY_WEBHOOK_SECRET || '';

const HORIZON_URL = process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org';
const NETWORK_PASSPHRASE =
  process.env.STELLAR_NETWORK_PASSPHRASE || StellarSdk.Networks.TESTNET;
const ASSET_LABEL = process.env.SMS_ASSET_LABEL || 'XLM';
const SOROBAN_RPC_URL = (process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org').trim();
const SOROBAN_CONTRACT_ID = (process.env.SOROBAN_CONTRACT_ID || '').trim();
const SOROBAN_SETTLE_FUNCTION = (process.env.SOROBAN_SETTLE_FUNCTION || 'settle').trim();
const SOROBAN_POLL_ATTEMPTS = parseInt(process.env.SOROBAN_POLL_ATTEMPTS, 10) || 30;
const SOROBAN_POLL_INTERVAL_MS = parseInt(process.env.SOROBAN_POLL_INTERVAL_MS, 10) || 1000;
const SOROBAN_SEND_ATTEMPTS = parseInt(process.env.SOROBAN_SEND_ATTEMPTS, 10) || 3;
const SOROBAN_SEND_RETRY_DELAY_MS = parseInt(process.env.SOROBAN_SEND_RETRY_DELAY_MS, 10) || 1500;
const SETTLEMENT_FEE_CAP_RAW = String(process.env.SETTLEMENT_FEE_CAP_STROOPS || '').trim();
const SETTLEMENT_FEE_CAP_STROOPS = /^\d+$/.test(SETTLEMENT_FEE_CAP_RAW) ? SETTLEMENT_FEE_CAP_RAW : null;
const SOROBAN_ENABLED = Boolean(SOROBAN_CONTRACT_ID);
const SETTLEMENT_MODE = (process.env.SETTLEMENT_MODE || 'v2').trim().toLowerCase();
const SETTLEMENT_V2 = SETTLEMENT_MODE === 'v2';
const SOROBAN_V2_CONTRACT_ID = (process.env.SOROBAN_V2_CONTRACT_ID || 'CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM').trim();
if (!['v1', 'v2'].includes(SETTLEMENT_MODE)) {
  console.error('[startup] SETTLEMENT_MODE must be "v1" or "v2".');
  process.exit(1);
}
if (SETTLEMENT_V2 && !SOROBAN_V2_CONTRACT_ID) {
  console.error('[startup] SETTLEMENT_MODE=v2 requires SOROBAN_V2_CONTRACT_ID.');
  process.exit(1);
}
const SETTLEMENT_SIGNER_SECRET = (process.env.SETTLEMENT_SIGNER_SECRET || '').trim();
let settlementKeypair = null;
if (SETTLEMENT_SIGNER_SECRET) {
  try {
    settlementKeypair = StellarSdk.Keypair.fromSecret(SETTLEMENT_SIGNER_SECRET);
  } catch (err) {
    log('error', 'settlement', 'SETTLEMENT_SIGNER_SECRET is not a valid Stellar secret key.');
  }
}
const FEE_BUMP_SECRET = (process.env.FEE_BUMP_SECRET || '').trim();
let feeBumpKeypair = null;
if (FEE_BUMP_SECRET) {
  try {
    feeBumpKeypair = StellarSdk.Keypair.fromSecret(FEE_BUMP_SECRET);
  } catch (err) {
    log('error', 'settlement', 'FEE_BUMP_SECRET is not a valid Stellar secret key. The sender will pay the network fee.');
  }
}
const REQUIRE_SIGNED_SMS = String(process.env.REQUIRE_SIGNED_SMS || 'true').toLowerCase() === 'true';
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || '';
const SMTP_HOST = (process.env.SMTP_HOST || '').trim();
const SMTP_PORT = parseInt(process.env.SMTP_PORT, 10) || 587;
const SMTP_SECURE = String(process.env.SMTP_SECURE || (SMTP_PORT === 465 ? 'true' : 'false')).toLowerCase() === 'true';
const SMTP_USER = (process.env.SMTP_USER || '').trim();
const SMTP_PASS = process.env.SMTP_PASS || '';
const MAIL_FROM = (process.env.MAIL_FROM || (SMTP_USER ? `OmniPay <${SMTP_USER}>` : '')).trim();
const APP_BASE_URL = (process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '');
const MAIL_ENABLED = Boolean(nodemailer && SMTP_HOST && SMTP_USER && SMTP_PASS && MAIL_FROM);
const mailTransport = MAIL_ENABLED
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000,
    })
  : null;
const REPLAY_CHECK_ENABLED =
  process.argv.includes('--replay-check') || String(process.env.REPLAY_CHECK || '').toLowerCase() === 'true';
const PROOF_CHECK_ENABLED =
  process.argv.includes('--proof-check') || String(process.env.PROOF_CHECK || '').toLowerCase() === 'true';
let db;
try {
  const serviceAccountPath = path.resolve(
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH || './serviceAccountKey.json'
  );

  if (!fs.existsSync(serviceAccountPath)) {
    throw new Error(`Service account file not found at: ${serviceAccountPath}`);
  }

  const serviceAccount = require(serviceAccountPath);

  if (!serviceAccount.private_key || !serviceAccount.client_email) {
    throw new Error(
      'Service account JSON is missing private_key or client_email — the file ' +
        'may be corrupted, truncated, or not the correct downloaded JSON.'
    );
  }

  initializeApp({
    credential: cert(serviceAccount),
    projectId: process.env.FIREBASE_PROJECT_ID,
  });
  db = getFirestore();
  log('ok', 'firebase', `Admin SDK initialized, project: ${process.env.FIREBASE_PROJECT_ID}`);
} catch (err) {
  console.error(
    '[firebase] Failed to initialize Admin SDK. Did you download the service ' +
      'account JSON (Firebase Console -> Project settings -> Service accounts) ' +
      'and point FIREBASE_SERVICE_ACCOUNT_PATH at it?\n',
    err.message
  );
  process.exit(1);
}

const usersCol = () => db.collection('users');
const eventsCol = () => db.collection('omnipay_events');
const smsEventsCol = () => db.collection('omnipay_sms_events');
const relayTransactionsCol = () => db.collection('omnipay_relay_transactions');
const horizon = new StellarSdk.Horizon.Server(HORIZON_URL);
const SorobanRpcNamespace = StellarSdk.rpc || StellarSdk.SorobanRpc;
let sorobanServer = null;
if (SOROBAN_ENABLED || SETTLEMENT_V2) {
  if (!SorobanRpcNamespace || !StellarSdk.Contract) {
    console.error('[startup] SOROBAN_CONTRACT_ID is set but the installed stellar-sdk has no Soroban support. Upgrade stellar-sdk to v11 or newer.');
    process.exit(1);
  }
  [
    ['SOROBAN_CONTRACT_ID', SOROBAN_CONTRACT_ID],
    ['SOROBAN_V2_CONTRACT_ID', SOROBAN_V2_CONTRACT_ID],
  ].forEach(([name, value]) => {
    if (!value) return;
    try {
      StellarSdk.StrKey.decodeContract(value);
    } catch (err) {
      console.error(`[startup] ${name} is not a valid contract address (expected a value starting with C).`);
      process.exit(1);
    }
  });
  sorobanServer = new SorobanRpcNamespace.Server(SOROBAN_RPC_URL, {
    allowHttp: SOROBAN_RPC_URL.startsWith('http://'),
  });
}

const HORIZON_RETRY_ATTEMPTS = 3;
const HORIZON_RETRY_BASE_DELAY_MS = 300;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetriableHorizonError(err) {
  if (!err.response) return true;
  const status = err.response.status;
  return status === 502 || status === 503 || status === 504;
}

async function withHorizonRetry(operation, options = {}) {
  const attempts = options.attempts || HORIZON_RETRY_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs || HORIZON_RETRY_BASE_DELAY_MS;
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      if (attempt === attempts || !isRetriableHorizonError(err)) {
        throw err;
      }
      const backoffMs = baseDelayMs * 2 ** (attempt - 1);
      log('warn', 'stellar', `Horizon call failed (attempt ${attempt}/${attempts}), retrying in ${backoffMs}ms - ${err.message}`);
      await delay(backoffMs);
    }
  }
  throw lastErr;
}

function requireSettlementSigner() {
  if (!settlementKeypair) throw new Error('settlement-signer-not-configured');
  return settlementKeypair;
}

async function isSettlementSignerEnabled(accountPublicKey) {
  const signer = requireSettlementSigner();
  const account = await withHorizonRetry(() => horizon.loadAccount(accountPublicKey));
  return (account.signers || []).some((s) => s.key === signer.publicKey() && Number(s.weight) > 0);
}

async function sendStellarPayment(senderPublicKey, destinationPublicKey, amount) {
  const senderAccount = await withHorizonRetry(() => horizon.loadAccount(senderPublicKey));

  const tx = new StellarSdk.TransactionBuilder(senderAccount, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      StellarSdk.Operation.payment({
        destination: destinationPublicKey,
        asset: StellarSdk.Asset.native(),
        amount: Number(amount).toFixed(7),
      })
    )
    .setTimeout(60)
    .build();

  tx.sign(requireSettlementSigner());
  const result = await withHorizonRetry(() => horizon.submitTransaction(tx));
  return result.hash;
}
async function sweepWalletFunds(fromPublicKey, toPublicKey) {
  const none = { swept: 0, txHash: null };
  if (!settlementKeypair || !fromPublicKey || !toPublicKey || fromPublicKey === toPublicKey) return none;
  try {
    const account = await withHorizonRetry(() => horizon.loadAccount(fromPublicKey));
    const signerEnabled = (account.signers || []).some(
      (s) => s.key === settlementKeypair.publicKey() && Number(s.weight) > 0
    );
    if (!signerEnabled) return { ...none, reason: 'signer-not-enabled' };
    const native = account.balances.find((b) => b.asset_type === 'native');
    if (!native) return none;
    const subentries = Number(account.subentry_count) || 0;
    const sponsoring = Number(account.num_sponsoring) || 0;
    const sponsored = Number(account.num_sponsored) || 0;
    const reserve = (2 + subentries + sponsoring - sponsored) * 0.5;
    const selling = parseFloat(native.selling_liabilities) || 0;
    const spendable = parseFloat(native.balance) - reserve - selling - 0.0001;
    const amount = Math.floor(spendable * 1e7) / 1e7;
    if (!(amount > 0)) return none;
    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        StellarSdk.Operation.payment({
          destination: toPublicKey,
          asset: StellarSdk.Asset.native(),
          amount: amount.toFixed(7),
        })
      )
      .setTimeout(60)
      .build();
    tx.sign(settlementKeypair);
    const result = await withHorizonRetry(() => horizon.submitTransaction(tx));
    return { swept: amount, txHash: result.hash };
  } catch (err) {
    const detail = err.response?.data?.extras?.result_codes || err.message;
    log('warn', 'wallet', `Fund transfer from previous wallet failed: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
    return { ...none, reason: 'transfer-failed' };
  }
}
async function getStellarNativeBalance(publicKey) {
  if (!publicKey) return null;
  try {
    const account = await withHorizonRetry(() => horizon.loadAccount(publicKey));
    const nativeBalance = account.balances.find((b) => b.asset_type === 'native');
    return nativeBalance ? parseFloat(nativeBalance.balance) : 0;
  } catch (err) {
    log('error', 'stellar', `Balance lookup failed for ${publicKey} - ${err.message}`);
    return null;
  }
}
function amountToStroops(amount) {
  const [whole, fraction] = Number(amount).toFixed(7).split('.');
  return BigInt(whole + fraction);
}

async function waitForSorobanTransaction(hash) {
  for (let attempt = 1; attempt <= SOROBAN_POLL_ATTEMPTS; attempt += 1) {
    const result = await sorobanServer.getTransaction(hash);
    if (result.status === 'SUCCESS') return result;
    if (result.status === 'FAILED') throw new Error('soroban-transaction-failed');
    await delay(SOROBAN_POLL_INTERVAL_MS);
  }
  throw new Error('soroban-confirmation-timeout');
}

async function invokeSorobanSettlement(senderPublicKey, recipientPublicKey, amount, requestId) {
  const sourceAccount = await sorobanServer.getAccount(senderPublicKey);
  const contract = new StellarSdk.Contract(SOROBAN_CONTRACT_ID);

  const tx = new StellarSdk.TransactionBuilder(sourceAccount, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        SOROBAN_SETTLE_FUNCTION,
        StellarSdk.nativeToScVal(String(requestId), { type: 'string' }),
        new StellarSdk.Address(senderPublicKey).toScVal(),
        new StellarSdk.Address(recipientPublicKey).toScVal(),
        StellarSdk.nativeToScVal(amountToStroops(amount), { type: 'i128' })
      )
    )
    .setTimeout(60)
    .build();

  const prepared = await sorobanServer.prepareTransaction(tx);
  prepared.sign(requireSettlementSigner());

  let submission = await sorobanServer.sendTransaction(prepared);
  for (let attempt = 1; submission.status === 'TRY_AGAIN_LATER' && attempt < SOROBAN_SEND_ATTEMPTS; attempt += 1) {
    await delay(SOROBAN_SEND_RETRY_DELAY_MS * attempt);
    submission = await sorobanServer.sendTransaction(prepared);
  }
  if (submission.status === 'ERROR' || submission.status === 'TRY_AGAIN_LATER') {
    throw new Error(`soroban-submit-${String(submission.status).toLowerCase()}`);
  }

  await waitForSorobanTransaction(submission.hash);
  return submission.hash;
}

const SOROBAN_NON_RETRYABLE = ['soroban-confirmation-timeout', 'soroban-transaction-failed'];

const SOROBAN_ALREADY_RECORDED = /Error\(Contract, #2\)|AlreadyRecorded/;

async function recordSettlementWithRetry(senderPublicKey, destinationPublicKey, amount, requestId) {
  let lastErr = null;
  for (let attempt = 1; attempt <= SOROBAN_SEND_ATTEMPTS; attempt += 1) {
    try {
      return await invokeSorobanSettlement(senderPublicKey, destinationPublicKey, amount, requestId);
    } catch (err) {
      if (SOROBAN_ALREADY_RECORDED.test(String(err.message))) {
        log('info', 'soroban', `Request ${requestId} is already recorded on the contract.`);
        return null;
      }
      lastErr = err;
      if (SOROBAN_NON_RETRYABLE.includes(err.message) || attempt === SOROBAN_SEND_ATTEMPTS) break;
      await delay(SOROBAN_SEND_RETRY_DELAY_MS * attempt);
    }
  }
  throw lastErr;
}

const OmniPayBackend = {
  async settlePayment(senderPublicKey, destinationPublicKey, amount) {
    return sendStellarPayment(senderPublicKey, destinationPublicKey, amount);
  },
  async recordSettlement(senderPublicKey, destinationPublicKey, amount, requestId) {
    return invokeSorobanSettlement(senderPublicKey, destinationPublicKey, amount, requestId);
  },
};
const { createSettlement } = require('./Settlement');
const settlementV2 = SETTLEMENT_V2
  ? createSettlement({
      StellarSdk,
      getServer: () => sorobanServer,
      contractId: SOROBAN_V2_CONTRACT_ID,
      networkPassphrase: NETWORK_PASSPHRASE,
      getSigner: requireSettlementSigner,
      getFeeBumpSigner: () => feeBumpKeypair,
      delay,
      settleFunction: SOROBAN_SETTLE_FUNCTION,
      pollAttempts: SOROBAN_POLL_ATTEMPTS,
      pollIntervalMs: SOROBAN_POLL_INTERVAL_MS,
      sendAttempts: SOROBAN_SEND_ATTEMPTS,
      retryDelayMs: SOROBAN_SEND_RETRY_DELAY_MS,
      feeCapStroops: SETTLEMENT_FEE_CAP_STROOPS,
    })
  : null;
const { buildSignedPayloadString, verifySignature, verifySignatureV2, SIGNATURE_MAX_SKEW_MS } = require('./Signature');
const { createSignedPayments } = require('./SignedPayments');
const { createSep10 } = require('./Sep10');
const { createRelay } = require('./Relay');
const {
  signedRequestsCol,
  usedNoncesCol,
  shortRef,
  getRegisteredSigningKey,
  claimSignedRequest,
  finishSignedRequest,
} = createRelay({ getDb: () => db, FieldValue, log });
const REJECTED_SEND_CODES = ['insufficient-balance', 'self-send'];
function verifyPinHash(pin, hash, saltHex) {
  if (!pin || !hash || !saltHex) return false;
  const PREFIX = 'pbkdf2-sha256$';
  if (String(hash).indexOf(PREFIX) !== 0) return false;
  const parts = String(hash).slice(PREFIX.length).split('$');
  const iterations = parseInt(parts[0], 10);
  const expectedHex = parts[1] || '';
  if (!iterations || !expectedHex || !/^[0-9a-f]+$/i.test(expectedHex)) return false;
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const derived = crypto.pbkdf2Sync(String(pin), salt, iterations, 32, 'sha256');
    const actual = crypto.createHmac('sha256', derived).update('OmniPay secret record').digest('hex');
    const actualBuf = Buffer.from(actual, 'hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch (err) {
    return false;
  }
}

const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 15 * 60 * 1000;
const pinAttempts = new Map();

function isPinLocked(phone) {
  const key = normalizePhone(phone);
  const rec = pinAttempts.get(key);
  if (!rec) return false;
  if (rec.lockedUntil && Date.now() < rec.lockedUntil) return true;
  if (rec.lockedUntil && Date.now() >= rec.lockedUntil) {
    pinAttempts.delete(key);
  }
  return false;
}

function registerPinFailure(phone) {
  const key = normalizePhone(phone);
  const rec = pinAttempts.get(key) || { count: 0, lockedUntil: 0, lastAttempt: 0 };
  rec.count += 1;
  rec.lastAttempt = Date.now();
  if (rec.count >= PIN_MAX_ATTEMPTS) {
    rec.lockedUntil = Date.now() + PIN_LOCKOUT_MS;
  }
  pinAttempts.set(key, rec);
}

function cleanupExpiredPinAttempts() {
  const now = Date.now();
  let removed = 0;
  for (const [key, rec] of pinAttempts.entries()) {
    const isExpiredLock = rec.lockedUntil && now >= rec.lockedUntil;
    const isStaleUnlocked = !rec.lockedUntil && now - (rec.lastAttempt || 0) > PIN_LOCKOUT_MS;
    if (isExpiredLock || isStaleUnlocked) {
      pinAttempts.delete(key);
      removed += 1;
    }
  }
  if (removed > 0) {
    log('info', 'cleanup', `Removed ${removed} expired pinAttempts entr${removed === 1 ? 'y' : 'ies'} (${pinAttempts.size} remaining)`);
  }
}

function clearPinFailures(phone) {
  pinAttempts.delete(normalizePhone(phone));
}
function normalizePhone(raw) {
  if (!raw) return '';
  return raw.trim();
}
const SMS_RATE_LIMIT_MAX = 10;
const SMS_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const smsRateLimits = new Map();

function consumeSmsRateLimit(phone) {
  const key = normalizePhone(phone);
  const now = Date.now();
  const rec = smsRateLimits.get(key);

  if (!rec || now - rec.windowStartedAt >= SMS_RATE_LIMIT_WINDOW_MS) {
    smsRateLimits.set(key, { count: 1, windowStartedAt: now });
    return true;
  }

  if (rec.count >= SMS_RATE_LIMIT_MAX) {
    return false;
  }

  rec.count += 1;
  smsRateLimits.set(key, rec);
  return true;
}

function cleanupExpiredSmsRateLimits() {
  const now = Date.now();
  let removed = 0;
  for (const [key, rec] of smsRateLimits.entries()) {
    if (now - rec.windowStartedAt >= SMS_RATE_LIMIT_WINDOW_MS) {
      smsRateLimits.delete(key);
      removed += 1;
    }
  }
  if (removed > 0) {
    log('info', 'cleanup', `Removed ${removed} expired smsRateLimits entr${removed === 1 ? 'y' : 'ies'} (${smsRateLimits.size} remaining)`);
  }
}

const MAP_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
setInterval(() => {
  cleanupExpiredPinAttempts();
  cleanupExpiredSmsRateLimits();
}, MAP_CLEANUP_INTERVAL_MS).unref();

async function findUserByPhone(phone) {
  const clean = normalizePhone(phone);
  if (!clean) return null;

  const snap = await usersCol().where('phone', '==', clean).limit(2).get();
  if (snap.size === 1) {
    return { id: snap.docs[0].id, ...snap.docs[0].data() };
  }
  if (snap.size > 1) return null;
  const last9 = clean.replace(/\D/g, '').slice(-9);
  if (!last9) return null;

  const all = await usersCol().get();
  const matches = all.docs.filter((d) => {
    const p = (d.data().phone || '').replace(/\D/g, '').slice(-9);
    return p === last9;
  });
  return matches.length === 1 ? { id: matches[0].id, ...matches[0].data() } : null;
}

async function findRecipient(identifier) {
  const raw = identifier.trim().replace(/^@/, '');
  try {
    const byId = await usersCol().doc(raw).get();
    if (byId.exists) return { id: byId.id, ...byId.data() };
  } catch (err) {
  }
  if (StellarSdk.StrKey.isValidEd25519PublicKey(raw)) {
    const byWallet = await usersCol().where('walletPublic', '==', raw).limit(1).get();
    if (!byWallet.empty) return { id: byWallet.docs[0].id, ...byWallet.docs[0].data() };
  }
  for (const candidate of [...new Set([raw, raw.toLowerCase()])]) {
    const snap = await usersCol().where('username', '==', candidate).limit(1).get();
    if (!snap.empty) return { id: snap.docs[0].id, ...snap.docs[0].data() };
  }
  return findUserByPhone(raw);
}
async function sendSms(toNumber, text) {
  if (!GATEWAY_BASE_URL) {
    log('warn', 'sms', `No gateway URL configured, skipping send to ${toNumber}`);
    return;
  }
  log('info', 'sms', `Sending reply to ${toNumber} via ${GATEWAY_BASE_URL}${GATEWAY_MESSAGE_PATH}`);
  try {
    const response = await axios.post(
      `${GATEWAY_BASE_URL}${GATEWAY_MESSAGE_PATH}`,
      { textMessage: { text }, phoneNumbers: [toNumber] },
      {
        auth: { username: GATEWAY_USER, password: GATEWAY_PASS },
        timeout: 15000,
      }
    );
    const data = response.data || {};
    const state = data.state ? `, ${data.state}` : '';
    const id = data.id ? `, id ${data.id}` : '';
    log('ok', 'sms', `Reply accepted by gateway for ${toNumber} (HTTP ${response.status}${state}${id})`);
  } catch (err) {
    const detail = err.response?.data ? JSON.stringify(err.response.data) : err.message;
    const status = err.response?.status ? `HTTP ${err.response.status} - ` : '';
    log('error', 'sms', `Failed to send reply to ${toNumber}: ${status}${detail}`);
  }
}
function verifyWebhookSignature(rawBody, headers) {
  if (!GATEWAY_WEBHOOK_SECRET) {
    log('error', 'webhook', 'SMS_GATEWAY_WEBHOOK_SECRET is not set — rejecting all webhook calls until it is configured.');
    return false;
  }
  const signature = headers['x-signature'];
  const timestamp = headers['x-timestamp'];
  if (!signature || !timestamp) return false;

  const expected = crypto
    .createHmac('sha256', GATEWAY_WEBHOOK_SECRET)
    .update(rawBody + timestamp)
    .digest('hex');

  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false;
  }
}
async function logEvent(userId, icon, message, type) {
  try {
    await eventsCol().add({
      userId,
      icon,
      message,
      type,
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    log('error', 'firestore', `logEvent failed: ${err.message}`);
  }
}

async function recordTransaction(userDocId, txRecord) {
  try {
    await usersCol()
      .doc(userDocId)
      .update({
        transactions: FieldValue.arrayUnion(txRecord),
      });
  } catch (err) {
    log('error', 'firestore', `recordTransaction failed: ${err.message}`);
  }
}
const RELAY_STATUS = {
  RECEIVED: 'received',
  VALIDATION_FAILED: 'validation_failed',
  VALIDATED: 'validated',
  SUBMITTED: 'submitted',
  CONFIRMED: 'confirmed',
  SETTLED: 'settled',
  FAILED: 'failed',
  QUEUED: 'queued',
};
async function createRelayRecord({ channel, senderPhone, senderId, recipient, amount, signedPayload }) {
  const ref = relayTransactionsCol().doc();
  const now = Date.now();
  try {
    await ref.set({
      channel,
      senderPhone: senderPhone || null,
      senderId: senderId || null,
      recipient: recipient != null ? String(recipient) : null,
      amount: amount != null ? Number(amount) : null,
      signedPayload: signedPayload || null,
      signatureValidation: null,
      status: RELAY_STATUS.RECEIVED,
      statusHistory: [{ status: RELAY_STATUS.RECEIVED, at: now }],
      txHash: null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    log('error', 'relay', `Failed to create record: ${err.message}`);
  }
  return ref.id;
}
async function updateRelayStatus(relayId, status, fields = {}) {
  if (!relayId) return;
  const { detail, ...rest } = fields;
  const historyEntry = { status, at: Date.now() };
  if (detail !== undefined) {
    historyEntry.detail = typeof detail === 'string' ? detail : JSON.stringify(detail);
  }
  try {
    await relayTransactionsCol()
      .doc(relayId)
      .update({
        status,
        ...rest,
        statusHistory: FieldValue.arrayUnion(historyEntry),
        updatedAt: FieldValue.serverTimestamp(),
      });
  } catch (err) {
    log('error', 'relay', `Failed to update ${relayId} to ${status}: ${err.message}`);
  }
}
async function updateRelayFields(relayId, fields) {
  if (!relayId) return;
  try {
    await relayTransactionsCol()
      .doc(relayId)
      .update({ ...fields, updatedAt: FieldValue.serverTimestamp() });
  } catch (err) {
    log('error', 'relay', `Failed to update fields on ${relayId}: ${err.message}`);
  }
}
async function recordSignatureValidation(relayId, ok, reason) {
  if (!relayId) return;
  try {
    await relayTransactionsCol()
      .doc(relayId)
      .update({
        signatureValidation: {
          result: ok ? 'passed' : 'failed',
          reason: ok ? null : reason || 'unknown',
          checkedAt: Date.now(),
        },
        updatedAt: FieldValue.serverTimestamp(),
      });
  } catch (err) {
    log('error', 'relay', `Failed to record signature validation for ${relayId}: ${err.message}`);
  }
}

function logSignedPayload(signedPayload, ok, reason) {
  if (!signedPayload) return;
  const sigPreview = String(signedPayload.signature || '').slice(0, 16);
  const outcome = ok ? 'PASSED' : `FAILED (${reason})`;
  log(
    ok ? 'ok' : 'warn',
    'sms',
    `Signed payload | senderId=${signedPayload.senderId} recipientId=${signedPayload.recipientId} amount=${signedPayload.amount} timestamp=${signedPayload.timestamp} nonce=${signedPayload.nonce} requestId=${signedPayload.requestId} signature=${sigPreview}... | validation=${outcome}`
  );
}

function buildSmsEventKey(senderPhone, messageText, payload) {
  const providerId =
    payload &&
    (payload.id || payload.messageId || payload.uuid || payload.eventId || payload.smsId);

  if (providerId) {
    return `provider-${crypto.createHash('sha256').update(String(providerId)).digest('hex')}`;
  }

  const sourceTimestamp =
    payload &&
    (payload.timestamp || payload.createdAt || payload.receivedAt || payload.date);
  const timeBucket = sourceTimestamp ? String(sourceTimestamp) : String(Math.floor(Date.now() / 30000));
  const fingerprint = [
    normalizePhone(senderPhone),
    String(messageText || '').trim(),
    timeBucket,
  ].join('\n');

  return `fingerprint-${crypto.createHash('sha256').update(fingerprint).digest('hex')}`;
}

async function claimSmsEvent(eventKey, senderPhone, messageText) {
  if (!eventKey) return true;

  const eventRef = smsEventsCol().doc(eventKey);
  try {
    await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(eventRef);
      if (existing.exists) {
        throw new Error('duplicate-sms-event');
      }

      transaction.create(eventRef, {
        kind: 'sms:received',
        status: 'processing',
        senderPhone: normalizePhone(senderPhone),
        messageHash: crypto
          .createHash('sha256')
          .update(String(messageText || ''))
          .digest('hex'),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    return true;
  } catch (err) {
    if (err.message === 'duplicate-sms-event') {
      log('info', 'webhook', `Duplicate SMS event ignored: ${eventKey}`);
    } else {
      log('error', 'webhook', `Could not claim SMS event: ${err.message}`);
    }
    return false;
  }
}

async function finishSmsEvent(eventKey, status) {
  if (!eventKey) return;
  try {
    await smsEventsCol().doc(eventKey).update({
      status: status || 'processed',
      updatedAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    log('error', 'webhook', `Could not finalize SMS event: ${err.message}`);
  }
}
const MAX_AMOUNT_DECIMALS = 7;
const STRICT_AMOUNT_PATTERN = new RegExp(`^\\d+(\\.\\d{1,${MAX_AMOUNT_DECIMALS}})?$`);

function parseStrictAmount(raw) {
  if (raw === undefined || raw === null) return { ok: false, reason: 'amount-missing' };
  const str = typeof raw === 'string' ? raw.trim() : String(raw);
  if (!str) return { ok: false, reason: 'amount-missing' };
  if (!STRICT_AMOUNT_PATTERN.test(str)) return { ok: false, reason: 'amount-invalid-format' };
  const num = Number(str);
  if (!Number.isFinite(num)) return { ok: false, reason: 'amount-not-finite' };
  if (num <= 0) return { ok: false, reason: 'amount-not-positive' };
  return { ok: true, amount: num };
}

function isValidPin(pin) {
  return typeof pin === 'string' && /^\d{4,6}$/.test(pin);
}

function parseCommand(text) {
  const parts = text.trim().split(/\s+/);
  const cmd = (parts[0] || '').toUpperCase();

  if (cmd === 'SEND' && parts.length >= 4) {
    const sigIdx = parts.findIndex((p, i) => i >= 4 && p.toUpperCase() === 'SIG');

    let sendParts = parts;
    let sig = null;
    if (sigIdx !== -1) {
      sendParts = parts.slice(0, sigIdx);
      const sigParts = parts.slice(sigIdx + 1);
      if (sigParts.length < 4) return { type: 'UNKNOWN' };
      const signatureValue = sigParts.slice(3).join('+');
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signatureValue)) return { type: 'UNKNOWN' };
      sig = { timestamp: sigParts[0], nonce: sigParts[1], requestId: sigParts[2], signature: signatureValue };
    }

    const amountResult = parseStrictAmount(sendParts[1]);
    const pin = sendParts[sendParts.length - 1];
    const recipient = sendParts.slice(2, sendParts.length - 1).join(' ');
    if (amountResult.ok && recipient && isValidPin(pin)) {
      return { type: 'SEND', amount: amountResult.amount, recipient, pin, sig };
    }
  }
  if (
    (cmd === 'BAL' || cmd === 'BALANCE') &&
    parts.length === 2 &&
    /^\d{4,6}$/.test(parts[1])
  ) {
    return { type: 'BALANCE', pin: parts[1] };
  }
  return { type: 'UNKNOWN' };
}
async function completeSettlement({ sender, recipient, amount, mode, relayId, txHash, sorobanTxHash }) {
  const senderName = sender.username || sender.id;
  const recipientName = recipient.username || recipient.id;
  const icon = mode === 'sms' ? '📱' : '🔐';
  const channelNote = mode === 'sms' ? 'SMS' : 'signed API';
  const senderPublicKey = sender.walletPublic;
  const [chainSenderBal, chainRecipientBal] = await Promise.all([
    getStellarNativeBalance(senderPublicKey),
    getStellarNativeBalance(recipient.walletPublic),
  ]);

  const newSenderBal = chainSenderBal != null ? chainSenderBal : (sender.xlmBalance || 0) - amount;
  const newRecipientBal = chainRecipientBal != null ? chainRecipientBal : (recipient.xlmBalance || 0) + amount;

  await usersCol().doc(sender.id).update({ xlmBalance: newSenderBal });
  await usersCol().doc(recipient.id).update({ xlmBalance: newRecipientBal });

  const base = { id: 'tx-' + txHash.substring(0, 8), amount, status: 'synced', mode, txHash, ts: Date.now(), icon };
  if (sorobanTxHash) base.sorobanTxHash = sorobanTxHash;
  await recordTransaction(sender.id, { ...base, type: 'send', name: `To @${recipientName}`, note: `Sent via ${channelNote}` });
  await recordTransaction(recipient.id, { ...base, type: 'receive', name: `From @${senderName}`, note: `Received via ${channelNote}` });

  await updateRelayStatus(relayId, RELAY_STATUS.SETTLED);

  log('ok', 'payment', `${amount} ${ASSET_LABEL} settled via ${channelNote} | @${senderName} -> @${recipientName} | tx ${txHash.slice(0, 12)}...`);
  return { ok: true, txHash, sorobanTxHash, newSenderBal, newRecipientBal, relayId };
}

async function executeSend({ sender, recipient, amount, mode, relayId, requestId, signed }) {
  if ((sender.xlmBalance || 0) < amount) {
    await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'insufficient-balance' });
    return { ok: false, code: 'insufficient-balance', senderBalance: sender.xlmBalance || 0 };
  }
  if (recipient.id === sender.id) {
    await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'self-send' });
    return { ok: false, code: 'self-send' };
  }

  await updateRelayStatus(relayId, RELAY_STATUS.VALIDATED);

  if (!settlementKeypair) {
    await updateRelayStatus(relayId, RELAY_STATUS.FAILED, { detail: 'settlement-signer-not-configured' });
    return { ok: false, code: 'settlement-not-configured', detail: 'settlement-signer-not-configured', relayId };
  }
  let signerEnabled = false;
  try {
    signerEnabled = await isSettlementSignerEnabled(sender.walletPublic);
  } catch (err) {
    log('error', 'settlement', `Signer check failed for ${sender.walletPublic} - ${err.message}`);
  }
  if (!signerEnabled) {
    await updateRelayStatus(relayId, RELAY_STATUS.FAILED, { detail: 'settlement-signer-not-enabled' });
    return { ok: false, code: 'signer-not-enabled', detail: 'settlement-signer-not-enabled', relayId };
  }

  const senderName = sender.username || sender.id;
  const recipientName = recipient.username || recipient.id;
  const icon = mode === 'sms' ? '📱' : '🔐';
  const channelNote = mode === 'sms' ? 'SMS' : 'signed API';

  try {
    await updateRelayStatus(relayId, RELAY_STATUS.SUBMITTED);

    let txHash;
    let sorobanTxHash = null;
    let feeBumped = false;
    let estimatedFeeStroops = null;
    if (SETTLEMENT_V2) {
      try {
        const settleArgs = {
          requestId: requestId || relayId,
          from: sender.walletPublic,
          to: recipient.walletPublic,
          amount,
        };
        const forced = forcedFailures.take();
        if (forced) throw forced;
        const settled = signed
          ? await settlementV2.settleSignedDetailed({ ...settleArgs, ...signed })
          : await settlementV2.settleAtomicDetailed(settleArgs);
        txHash = settled.hash;
        feeBumped = settled.feeBumped;
        estimatedFeeStroops = settled.feeStroops || null;
      } catch (v2Err) {
        const code = v2Err.code === 'already-settled' ? 'duplicate-request' : v2Err.code || 'settlement-failed';
        log('error', 'settlement', `Atomic settlement failed (${code}): ${v2Err.message}`);
        if (retryQueue && isRetryableSettlementError(v2Err)) {
          const queued = await retryQueue.enqueue({
            relayId,
            requestId: requestId || relayId,
            mode,
            senderId: sender.id,
            recipientId: recipient.id,
            from: sender.walletPublic,
            to: recipient.walletPublic,
            amount,
            signed: signed || null,
            error: v2Err,
          });
          if (queued.ok) {
            await logEvent(sender.id, '⏳', `${channelNote} payment queued for retry: ${code}`, 'warn');
            await updateRelayFields(relayId, { sorobanContractId: SOROBAN_V2_CONTRACT_ID, retryQueued: true });
            await updateRelayStatus(relayId, RELAY_STATUS.QUEUED, { detail: code });
            return { ok: false, queued: true, code: 'queued', detail: code, relayId };
          }
        }
        await logEvent(sender.id, '❌', `${channelNote} payment failed: ${code}`, 'error');
        await updateRelayFields(relayId, {
          sorobanContractId: SOROBAN_V2_CONTRACT_ID,
          sorobanRecordStatus: 'failed',
          sorobanRecordError: `soroban:${v2Err.message}`,
          ...(v2Err.txHash ? { txHash: v2Err.txHash } : {}),
        });
        await updateRelayStatus(relayId, RELAY_STATUS.FAILED, { detail: code });
        return { ok: false, code, detail: code, relayId };
      }
      sorobanTxHash = txHash;
      await updateRelayStatus(relayId, RELAY_STATUS.CONFIRMED, { txHash });
      await updateRelayFields(relayId, {
        sorobanTxHash,
        sorobanContractId: SOROBAN_V2_CONTRACT_ID,
        sorobanRecordStatus: 'recorded',
        settlementPath: 'v2-atomic',
        feeBumped,
        ...(estimatedFeeStroops ? { estimatedFeeStroops } : {}),
        ...(feeBumped ? { feeSponsor: feeBumpKeypair.publicKey() } : {}),
      });
    } else {
      txHash = await OmniPayBackend.settlePayment(sender.walletPublic, recipient.walletPublic, amount);
      await updateRelayStatus(relayId, RELAY_STATUS.CONFIRMED, { txHash });

      if (SOROBAN_ENABLED) {
        try {
          sorobanTxHash = await recordSettlementWithRetry(
            sender.walletPublic,
            recipient.walletPublic,
            amount,
            requestId || relayId
          );
          await updateRelayFields(relayId, {
            sorobanTxHash,
            sorobanContractId: SOROBAN_CONTRACT_ID,
            sorobanRecordStatus: 'recorded',
          });
        } catch (sorobanErr) {
          log('error', 'soroban', `Contract record failed after payment ${txHash.slice(0, 12)}... settled: ${sorobanErr.message}`);
          await updateRelayFields(relayId, {
            sorobanContractId: SOROBAN_CONTRACT_ID,
            sorobanRecordStatus: 'failed',
            sorobanRecordError: `soroban:${sorobanErr.message}`,
          });
          await logEvent(sender.id, '⚠️', `${channelNote} payment settled; contract record pending`, 'warn');
        }
      }
    }

    return await completeSettlement({ sender, recipient, amount, mode, relayId, txHash, sorobanTxHash });
  } catch (err) {
    const detail = err.response?.data?.extras?.result_codes || err.message;
    log('error', 'stellar', `Payment failed: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
    await logEvent(sender.id, '❌', `${channelNote} payment failed: ${JSON.stringify(detail)}`, 'error');
    await updateRelayStatus(relayId, RELAY_STATUS.FAILED, { detail });
    return { ok: false, code: 'stellar-failed', detail, relayId };
  }
}
const recentSms = new Map();
const SMS_DEDUP_WINDOW_MS = parseInt(process.env.SMS_DEDUP_WINDOW_MS, 10) || 3000;

function isRecentDuplicateSms(phone, text) {
  const key = normalizePhone(phone) + '|' + String(text || '').trim();
  const now = Date.now();
  for (const [k, t] of recentSms) {
    if (now - t > SMS_DEDUP_WINDOW_MS) recentSms.delete(k);
  }
  if (recentSms.has(key)) return true;
  recentSms.set(key, now);
  return false;
}

async function handleIncomingSms(senderPhone, messageText, eventKey) {
  if (isRecentDuplicateSms(senderPhone, messageText)) {
    log('info', 'sms', `Duplicate webhook delivery ignored (same SMS received twice within ${SMS_DEDUP_WINDOW_MS}ms) from ${senderPhone}`);
    return;
  }
  if (!consumeSmsRateLimit(senderPhone)) {
    log('warn', 'sms', `Rate limit exceeded for sender: ${senderPhone}`);
    return;
  }

  const claimed = await claimSmsEvent(eventKey, senderPhone, messageText);
  if (!claimed) return;

  try {
    const command = parseCommand(messageText);
    log('info', 'sms', `Command ${command.type} from ${senderPhone}`);

    const sender = await findUserByPhone(senderPhone);
    if (!sender) {
      log('warn', 'sms', `No account linked to ${senderPhone}`);
      if (command.type === 'SEND') {
        const unknownRelayId = await createRelayRecord({
          channel: 'sms',
          senderPhone: normalizePhone(senderPhone),
          senderId: null,
          recipient: command.recipient,
          amount: command.amount,
          signedPayload: null,
        });
        await recordSignatureValidation(unknownRelayId, false, 'unknown-sender');
        await updateRelayStatus(unknownRelayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'unknown-sender' });
      }
      return;
    }

    if (command.type === 'BALANCE') {
      if (isPinLocked(senderPhone)) {
        await sendSms(
          senderPhone,
          'OmniPay: Too many wrong PIN attempts. Try again in a bit, or use the app.'
        );
        return;
      }

      if (!sender.smsPinHash || !sender.smsPinSalt) {
        log('warn', 'sms', `Sender doc ${sender.id} has no smsPinHash for BALANCE.`);
        await sendSms(
          senderPhone,
          'OmniPay: Balance PIN is not enabled yet. Log in to the app to set up your wallet.'
        );
        return;
      }
      const balancePinCheck = verifyPinHash(command.pin, sender.smsPinHash, sender.smsPinSalt);

      if (!balancePinCheck) {
        registerPinFailure(senderPhone);
        await logEvent(sender.id, '❌', 'SMS balance blocked: incorrect PIN', 'error');
        await sendSms(senderPhone, 'OmniPay: Incorrect PIN. Balance not sent.');
        return;
      }

      clearPinFailures(senderPhone);
      await sendSms(
        senderPhone,
        `OmniPay: Your balance is ${(sender.xlmBalance || 0).toFixed(4)} ${ASSET_LABEL}.`
      );
      return;
    }

    if (command.type === 'SEND') {
      const { amount, recipient: recipientIdentifier, pin, sig } = command;

      const signedPayload = sig
        ? {
            senderId: sender.id,
            recipientId: recipientIdentifier,
            amount: Number(amount).toFixed(7),
            timestamp: sig.timestamp,
            nonce: sig.nonce,
            requestId: sig.requestId,
            signature: sig.signature,
          }
        : null;

      const relayId = await createRelayRecord({
        channel: 'sms',
        senderPhone: normalizePhone(senderPhone),
        senderId: sender.id,
        recipient: recipientIdentifier,
        amount,
        signedPayload,
      });

      if (REQUIRE_SIGNED_SMS && !sig) {
        await recordSignatureValidation(relayId, false, 'signature-required');
        await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'signature-required' });
        await sendSms(senderPhone, 'OmniPay: This command must be signed. Update your OmniPay app to the latest version.');
        return;
      }

      if (sig) {
        const signingKey = getRegisteredSigningKey(sender);
        if (!signingKey) {
          logSignedPayload(signedPayload, false, 'no-registered-signing-key');
          await recordSignatureValidation(relayId, false, 'no-registered-signing-key');
          await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'no-registered-signing-key' });
          await sendSms(senderPhone, 'OmniPay: Your account has no registered signing key yet. Log in to the app once.');
          return;
        }
        const verifyResult = verifySignature({
          senderId: sender.id,
          recipientId: recipientIdentifier,
          amount,
          timestamp: sig.timestamp,
          nonce: sig.nonce,
          requestId: sig.requestId,
          signature: sig.signature,
          senderPublicKey: signingKey,
        });
        if (!verifyResult.ok) {
          log('warn', 'sms', `Signature rejected: ${verifyResult.reason} (sender: ${sender.id})`);
          logSignedPayload(signedPayload, false, verifyResult.reason);
          await recordSignatureValidation(relayId, false, verifyResult.reason);
          await logEvent(sender.id, '❌', `SMS payment blocked: bad signature (${verifyResult.reason})`, 'error');
          await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: `bad-signature:${verifyResult.reason}` });
          await sendSms(senderPhone, 'OmniPay: Signature check failed. Payment not sent.');
          return;
        }
        const claim = await claimSignedRequest(sig.requestId, sig.nonce, sender.id, { channel: 'sms', relayId });
        if (!claim.claimed) {
          logSignedPayload(signedPayload, false, claim.reason || 'duplicate-request');
          await recordSignatureValidation(relayId, false, claim.reason || 'duplicate-request');
          await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: claim.reason || 'duplicate-request' });
          if (claim.reason === 'claim-error') {
            await sendSms(senderPhone, 'OmniPay: Could not process your request right now. Nothing was deducted. Please try again.');
          } else if (['invalid-requestid', 'invalid-nonce'].includes(claim.reason)) {
            await sendSms(senderPhone, 'OmniPay: Invalid request. Payment not sent.');
          } else if (['duplicate-request', 'nonce-reused'].includes(claim.reason)) {
            await sendSms(senderPhone, 'OmniPay: Duplicate request ignored. No additional payment was made.');
          }
          return;
        }
        logSignedPayload(signedPayload, true);
        await recordSignatureValidation(relayId, true);
      }

      let requestOutcome = 'rejected';
      let requestExtra = {};
      try {
        if (isPinLocked(senderPhone)) {
          await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'pin-locked' });
          await sendSms(senderPhone, `OmniPay: Too many wrong PIN attempts. Try again in a bit, or use the app.`);
          return;
        }

        if (!sender.smsPinHash || !sender.smsPinSalt || !sender.walletPublic) {
          log('warn', 'sms', `Sender doc ${sender.id} has no SMS PIN record — log in to the app once to set up SMS payments.`);
          await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'wallet-not-setup' });
          await sendSms(senderPhone, 'OmniPay: SMS payments are not enabled for your wallet yet. Log in to the app to set it up.');
          return;
        }
        if (!verifyPinHash(pin, sender.smsPinHash, sender.smsPinSalt)) {
          registerPinFailure(senderPhone);
          await logEvent(sender.id, '❌', 'SMS payment blocked: incorrect PIN', 'error');
          await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'incorrect-pin' });
          await sendSms(senderPhone, 'OmniPay: Incorrect PIN. Payment not sent.');
          return;
        }
        clearPinFailures(senderPhone);

        const recipient = await findRecipient(recipientIdentifier);
        if (!recipient || !recipient.walletPublic) {
          await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'recipient-not-found' });
          await sendSms(senderPhone, `OmniPay: Recipient "${recipientIdentifier}" not found on OmniPay.`);
          return;
        }

        requestOutcome = 'failed';
        const result = await executeSend({
          sender,
          recipient,
          amount,
          mode: 'sms',
          relayId,
          requestId: sig ? sig.requestId : relayId,
        });

        if (result.queued) {
          requestOutcome = 'queued';
          requestExtra = { detail: result.detail };
          await sendSms(senderPhone, 'OmniPay: The network is busy. Your payment is queued and will be retried automatically. You will get an SMS when it is done.');
          return;
        }
        if (!result.ok) {
          requestOutcome = REJECTED_SEND_CODES.includes(result.code) ? 'rejected' : 'failed';
          requestExtra = { detail: result.code };
          if (result.code === 'insufficient-balance') {
            await sendSms(senderPhone, `OmniPay: Insufficient balance. You have ${result.senderBalance.toFixed(4)} ${ASSET_LABEL}.`);
          } else if (result.code === 'self-send') {
            await sendSms(senderPhone, "OmniPay: You can't send money to yourself.");
          } else if (result.code === 'signer-not-enabled') {
            await sendSms(senderPhone, 'OmniPay: SMS payments are not enabled for your wallet yet. Open the app and prepare an SMS payment once to enable it.');
          } else {
            await sendSms(senderPhone, `OmniPay: Payment failed (${JSON.stringify(result.detail)}). Nothing was deducted.`);
          }
          return;
        }

        requestOutcome = 'processed';
        requestExtra = { txHash: result.txHash, sorobanTxHash: result.sorobanTxHash };
        const recipientName = recipient.username || recipient.id;
        const senderName = sender.username || sender.id;
        await sendSms(
          senderPhone,
          `OmniPay: Sent ${amount} ${ASSET_LABEL} to ${recipientName}. New balance: ${result.newSenderBal.toFixed(4)} ${ASSET_LABEL}.\nTX: ${result.txHash}`
        );
        if (recipient.phone) {
          await sendSms(
            recipient.phone,
            `OmniPay: You received ${amount} ${ASSET_LABEL} from ${senderName}. New balance: ${result.newRecipientBal.toFixed(4)} ${ASSET_LABEL}.`
          );
        }
      } finally {
        if (sig) await finishSignedRequest(sig.requestId, requestOutcome, requestExtra);
      }
      return;
    }
    if (/^\s*SEND\b/i.test(messageText)) {
      const malformedRelayId = await createRelayRecord({
        channel: 'sms',
        senderPhone: normalizePhone(senderPhone),
        senderId: sender.id,
        recipient: null,
        amount: null,
        signedPayload: null,
      });
      await updateRelayStatus(malformedRelayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'malformed-command' });
      log('warn', 'sms', `REJECTED (malformed SEND command) | sender=${sender.id} relayId=${malformedRelayId}`);
    }
    await sendSms(
      senderPhone,
      'OmniPay commands: "SEND <amount> <username|number> <pin>" or "BAL <pin>" to check your balance.'
    );
  } finally {
    await finishSmsEvent(eventKey, 'processed');
  }
}
const app = express();
app.set('trust proxy', 1);

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        upgradeInsecureRequests: null,
        scriptSrc: [
          "'self'",
          'https://www.gstatic.com',
          'https://cdnjs.cloudflare.com',
          'https://cdn.jsdelivr.net',
        ],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: [
          "'self'",
          'https://horizon-testnet.stellar.org',
          'https://friendbot.stellar.org',
          'https://api.coingecko.com',
          'https://min-api.cryptocompare.com',
          'https://firestore.googleapis.com',
          'https://identitytoolkit.googleapis.com',
          'https://securetoken.googleapis.com',
          'https://www.gstatic.com',
          'https://cdnjs.cloudflare.com',
          'https://cdn.jsdelivr.net',
          'https://fonts.googleapis.com',
          'https://fonts.gstatic.com',
        ],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
      if (origin === 'null' && process.env.NODE_ENV !== 'production') return callback(null, true);
      return callback(null, false);
    },
    methods: ['GET', 'POST'],
  })
);

const defaultJsonParser = express.json({
  limit: '20kb',
  verify: (req, _res, buf) => {
    req.rawBody = buf.toString('utf8');
  },
});
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/api/support-uploads') return next();
  return defaultJsonParser(req, res, next);
});
const PUBLIC_DIR = path.join(__dirname, 'public');
const PWA_FILES = {
  'sw.js': 'application/javascript; charset=utf-8',
  'manifest.webmanifest': 'application/manifest+json; charset=utf-8',
};
Object.keys(PWA_FILES).forEach((name) => {
  app.get('/' + name, (_req, res) => {
    const inPublic = path.join(PUBLIC_DIR, name);
    const filePath = fs.existsSync(inPublic) ? inPublic : path.join(__dirname, name);
    if (!fs.existsSync(filePath)) return res.status(404).end();
    res.set('Content-Type', PWA_FILES[name]);
    res.set('Cache-Control', 'no-cache');
    if (name === 'sw.js') res.set('Service-Worker-Allowed', '/');
    return res.sendFile(filePath);
  });
});
function buildStellarToml() {
  const text = (value) => JSON.stringify(String(value));
  const lines = ['VERSION="2.0.0"', `NETWORK_PASSPHRASE=${text(NETWORK_PASSPHRASE)}`];
  if (feeBumpKeypair) lines.push(`ACCOUNTS=[${text(feeBumpKeypair.publicKey())}]`);
  if (sep10.enabled) {
    lines.push(`WEB_AUTH_ENDPOINT=${text(`https://${sep10.homeDomain}/auth`)}`, `SIGNING_KEY=${text(sep10.signingKey)}`);
  }
  lines.push(
    '',
    '[DOCUMENTATION]',
    'ORG_NAME="OmniPay"',
    `ORG_URL=${text(resolveAppBaseUrl() || 'https://omnipay.website')}`,
    'ORG_DESCRIPTION="OmniPay lets people send payments on the Stellar network by SMS when they are offline. Currently running on Stellar Testnet."'
  );
  return lines.join('\n') + '\n';
}
app.get('/.well-known/stellar.toml', (_req, res) => {
  res.set({
    'Content-Type': 'text/plain; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'public, max-age=300',
  });
  res.send(buildStellarToml());
});
if (fs.existsSync(PUBLIC_DIR)) {
  app.use(express.static(PUBLIC_DIR, { index: 'index.html', dotfiles: 'ignore' }));
} else {
  const FRONTEND_FILES = ['index.html', 'styles.css', 'script.js'];
  FRONTEND_FILES.forEach((name) => {
    const filePath = path.join(__dirname, name);
    app.get('/' + (name === 'index.html' ? '' : name), (_req, res) => {
      if (!fs.existsSync(filePath)) return res.status(404).end();
      res.sendFile(filePath);
    });
  });
}
const BRAND_ASSETS = ['OMNIPAY LOGO 4.png', 'OMNIPAY LOGO 5.png', 'OMNIPAYLOGO.ico'];
BRAND_ASSETS.forEach((name) => {
  const filePath = path.join(__dirname, name);
  const routePath = encodeURIComponent(name).replace(/%2F/g, '/');
  app.get('/' + routePath, (_req, res) => {
    if (!fs.existsSync(filePath)) return res.status(404).end();
    res.sendFile(filePath);
  });
});
const paymentEndpointLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many requests, please try again later' },
});

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function checkFirestore() {
  const started = Date.now();
  try {
    if (!db) throw new Error('Firestore not initialized');
    await withTimeout(db.listCollections(), 4000);
    return { status: 'ok', latencyMs: Date.now() - started };
  } catch (err) {
    return { status: 'error', latencyMs: Date.now() - started, message: err.message };
  }
}

async function checkHorizon() {
  const started = Date.now();
  try {
    await withTimeout(axios.get(HORIZON_URL, { timeout: 4000 }), 4000);
    return { status: 'ok', latencyMs: Date.now() - started };
  } catch (err) {
    return { status: 'error', latencyMs: Date.now() - started, message: err.message };
  }
}

async function checkSoroban() {
  const started = Date.now();
  try {
    await withTimeout(sorobanServer.getHealth(), 4000);
    return { status: 'ok', latencyMs: Date.now() - started };
  } catch (err) {
    return { status: 'error', latencyMs: Date.now() - started, message: err.message };
  }
}

app.get('/health', async (_req, res) => {
  const [firestoreCheck, horizonCheck, sorobanCheck] = await Promise.all([
    checkFirestore(),
    checkHorizon(),
    sorobanServer ? checkSoroban() : Promise.resolve(null),
  ]);
  const services = { firestore: firestoreCheck, horizon: horizonCheck };
  if (sorobanCheck) services.soroban = sorobanCheck;
  const allOk = Object.values(services).every((svc) => svc.status === 'ok');
  res.status(allOk ? 200 : 503).json({
    ok: allOk,
    timestamp: new Date().toISOString(),
    services,
  });
});
app.get('/api/settlement-signer', (_req, res) => {
  if (!settlementKeypair) {
    return res.status(503).json({ error: 'settlement signer not configured' });
  }
  return res.json({ publicKey: settlementKeypair.publicKey(), networkPassphrase: NETWORK_PASSPHRASE });
});

function requireAdminKey(req, res, next) {
  if (!ADMIN_API_KEY) {
    return res.status(503).json({ error: 'admin endpoints disabled — set ADMIN_API_KEY' });
  }
  const provided = req.headers['x-admin-key'];
  const expected = Buffer.from(ADMIN_API_KEY);
  const got = Buffer.from(String(provided || ''));
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  next();
}
app.get('/admin', (_req, res) => {
  const file = path.join(PUBLIC_DIR, 'admin.html');
  if (!fs.existsSync(file)) return res.status(404).end();
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  return res.sendFile(file);
});
const RECIPIENT_DIRECTORY_TTL_MS = 30 * 1000;
let recipientDirectory = { loadedAt: 0, rows: [] };

const recipientSearchLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many requests, please try again later' },
});

const recipientSearchUserLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `uid:${req.authUid || 'anonymous'}`,
  message: { error: 'too many requests, please try again later' },
});

const privacyWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many requests, please try again later' },
});

const DEFAULT_PRIVACY = {
  showFullName: false,
  findByName: true,
  findByPhone: true,
  hideFromSearch: false,
};

function normalizePrivacy(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  return {
    showFullName: p.showFullName === true,
    findByName: p.findByName !== false,
    findByPhone: p.findByPhone !== false,
    hideFromSearch: p.hideFromSearch === true,
  };
}

function maskName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  if (parts.length === 1) return Array.from(parts[0])[0] + '•••';
  const last = Array.from(parts[parts.length - 1])[0].toUpperCase();
  return parts.slice(0, -1).join(' ') + ' ' + last + '.';
}

function maskNameDisplay(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  if (parts.length === 1) return Array.from(parts[0])[0] + '•••';
  const last = Array.from(parts[parts.length - 1])[0].toUpperCase();
  const first = parts.slice(0, -1).map((p) => Array.from(p)[0].toUpperCase() + '•••').join(' ');
  return first + ' ' + last + '.';
}

async function requireUserToken(req, res, next) {
  const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  if (!match) return res.status(401).json({ error: 'authentication required' });
  try {
    const decoded = await getAuth().verifyIdToken(match[1]);
    req.authUid = decoded.uid;
    req.authTime = Number(decoded.auth_time) || 0;
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'invalid or expired session' });
  }
}

async function loadRecipientDirectory(force = false) {
  if (!force && Date.now() - recipientDirectory.loadedAt < RECIPIENT_DIRECTORY_TTL_MS) return recipientDirectory.rows;
  const snap = await usersCol().select('name', 'username', 'phone', 'walletPublic', 'privacy').get();
  const rows = snap.docs
    .map((doc) => {
      const u = doc.data() || {};
      const name = String(u.name || '').trim();
      const username = String(u.username || '').trim();
      const phone = String(u.phone || '').trim();
      const searchMasked = maskName(name);
      const maskedName = maskNameDisplay(name);
      return {
        uid: doc.id,
        name,
        nameLower: name.toLowerCase(),
        maskedName,
        maskedSearch: searchMasked.toLowerCase().replace(/[.•]/g, '').replace(/\s+/g, ' ').trim(),
        privacy: normalizePrivacy(u.privacy),
        username,
        usernameLower: username.toLowerCase(),
        phone,
        phoneDigits: phone.replace(/\D/g, ''),
        phoneNational: phone.replace(/\D/g, '').replace(/^(63|0)/, ''),
        walletPublic: String(u.walletPublic || '').trim(),
      };
    })
    .filter((row) => StellarSdk.StrKey.isValidEd25519PublicKey(row.walletPublic));
  recipientDirectory = { loadedAt: Date.now(), rows };
  return rows;
}

function maskPhone(phone) {
  const s = String(phone || '').replace(/\s/g, '');
  if (s.length <= 6) return s;
  return s.slice(0, 4) + '•'.repeat(s.length - 7) + s.slice(-3);
}

function searchRecipientRows(rows, q) {
  const needle = q.replace(/^@/, '').toLowerCase();
  const tokens = needle.split(/\s+/).filter(Boolean);
  const phoneLike = /^[+\d\s().-]+$/.test(q);
  const qDigits = phoneLike ? q.replace(/\D/g, '') : '';
  const qNational = qDigits.replace(/^(63|0)/, '');
  const walletQuery = StellarSdk.StrKey.isValidEd25519PublicKey(q.toUpperCase()) ? q.toUpperCase() : '';
  const nameSearchable = !phoneLike && needle.replace(/[^\p{L}\p{N}]/gu, '').length >= 3;

  const scored = [];
  const exact = new Set();
  for (const row of rows) {
    if (row.privacy.hideFromSearch) continue;
    let score = null;
    const consider = (value) => { if (score === null || value < score) score = value; };

    if (walletQuery && row.walletPublic === walletQuery) {
      consider(0);
      exact.add(row.uid);
    }
    if (row.usernameLower) {
      if (row.usernameLower === needle) { consider(1); exact.add(row.uid); }
      else if (row.usernameLower.startsWith(needle)) consider(2);
      else if (row.usernameLower.includes(needle)) consider(4);
    }
    if (nameSearchable && row.privacy.findByName) {
      const hay = row.privacy.showFullName ? row.nameLower : row.maskedSearch;
      if (hay) {
        if (hay === needle) consider(1);
        else if (hay.startsWith(needle)) consider(2);
        else if (tokens.length && tokens.every((t) => hay.includes(t))) consider(3);
      }
    }
    if (row.privacy.findByPhone && qDigits.length >= 3 && row.phoneDigits) {
      if (row.phoneDigits.includes(qDigits) || (qNational.length >= 3 && row.phoneNational.includes(qNational))) {
        const sameNumber = row.phoneNational === qNational || row.phoneDigits === qDigits;
        consider(sameNumber ? 1 : 3);
        if (sameNumber && qNational.length >= 9) exact.add(row.uid);
      }
    }
    if (score !== null) scored.push({ score, row });
  }
  scored.sort((a, b) => a.score - b.score || a.row.nameLower.localeCompare(b.row.nameLower));
  return { matches: scored.map((s) => s.row), exact, revealPhone: qDigits.length >= 7 };
}

app.get('/api/search-recipients', recipientSearchLimiter, requireUserToken, recipientSearchUserLimiter, async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 64);
  if (q.length < 2) return res.json({ results: [] });

  try {
    let rows = await loadRecipientDirectory();
    let found = searchRecipientRows(rows, q);
    if (!found.matches.length) {
      rows = await loadRecipientDirectory(true);
      found = searchRecipientRows(rows, q);
    }
    const others = found.matches.filter((row) => row.uid !== req.authUid);
    const selfMatch = others.length === 0 && found.matches.length > 0;
    const results = others.slice(0, 8).map((row) => ({
      uid: row.uid,
      name: !row.name
        ? row.username
        : (row.privacy.showFullName || found.exact.has(row.uid)) ? row.name : row.maskedName,
      username: row.username,
      phone: found.revealPhone ? row.phone : maskPhone(row.phone),
      walletPublic: row.walletPublic,
    }));
    return res.json({ results, selfMatch });
  } catch (err) {
    log('error', 'search', `Recipient search failed: ${err.message}`);
    return res.status(500).json({ error: 'search unavailable' });
  }
});

const contactsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many requests, please try again later' },
});

const supportUploadsCol = () => db.collection('omnipay_support_uploads');
const supportJsonParser = express.json({ limit: '700kb' });
const supportIpLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many requests, please try again later' },
});
const supportUserLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `support:${req.authUid || 'anon'}`,
  validate: false,
  message: { error: 'too many uploads, please try again later' },
});
const SUPPORT_IMAGE_MAX = 450000;
const SUPPORT_THUMB_MAX = 40000;
const SUPPORT_DATA_URL = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;

function validSupportImage(value, maxLen) {
  if (typeof value !== 'string' || value.length > maxLen) return false;
  const match = SUPPORT_DATA_URL.exec(value);
  if (!match) return false;
  const head = Buffer.from(match[1].slice(0, 16), 'base64');
  return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
}

app.post('/api/support-uploads', supportIpLimiter, requireUserToken, supportUserLimiter, supportJsonParser, async (req, res) => {
  const body = req.body || {};
  if (!validSupportImage(body.image, SUPPORT_IMAGE_MAX) || !validSupportImage(body.thumb, SUPPORT_THUMB_MAX)) {
    return res.status(400).json({ error: 'invalid image' });
  }
  const note = String(body.note || '').trim().slice(0, 200);
  const userType = ['new', 'repeat'].includes(String(body.userType)) ? String(body.userType) : '';
  try {
    const snap = await usersCol().doc(req.authUid).get();
    if (!snap.exists) return res.status(404).json({ error: 'account not found' });
    const user = snap.data() || {};
    const ref = await supportUploadsCol().add({
      uid: req.authUid,
      username: String(user.username || ''),
      name: String(user.name || ''),
      note,
      userType,
      image: body.image,
      thumb: body.thumb,
      size: body.image.length,
      createdAt: Date.now(),
    });
    return res.json({ ok: true, id: ref.id });
  } catch (err) {
    log('error', 'support', `Upload failed: ${err.message}`);
    return res.status(500).json({ error: 'could not save screenshot' });
  }
});

const MAX_CONTACTS = 200;

function sanitizeContacts(input) {
  if (!Array.isArray(input) || input.length > MAX_CONTACTS) return null;
  const seen = new Set();
  const out = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') return null;
    const username = String(item.username || '').trim();
    if (!/^[^\s|]{1,40}$/.test(username)) return null;
    const key = username.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const wallet = String(item.walletPublic || '').trim();
    const addedAt = Number(item.addedAt);
    out.push({
      username,
      name: String(item.name || '').trim().slice(0, 80),
      nickname: String(item.nickname || '').trim().slice(0, 40),
      walletPublic: StellarSdk.StrKey.isValidEd25519PublicKey(wallet) ? wallet : '',
      addedAt: Number.isFinite(addedAt) && addedAt > 0 ? addedAt : Date.now(),
    });
  }
  return out;
}

app.get('/api/contacts', contactsLimiter, requireUserToken, async (req, res) => {
  try {
    const snap = await usersCol().doc(req.authUid).get();
    if (!snap.exists) return res.status(404).json({ error: 'account not found' });
    const data = snap.data() || {};
    return res.json({
      contacts: Array.isArray(data.contacts) ? data.contacts : [],
      updatedAt: Number(data.contactsUpdatedAt) || 0,
    });
  } catch (err) {
    log('error', 'contacts', `Load failed: ${err.message}`);
    return res.status(500).json({ error: 'contacts unavailable' });
  }
});

app.put('/api/contacts', contactsLimiter, requireUserToken, async (req, res) => {
  const contacts = sanitizeContacts(req.body && req.body.contacts);
  if (!contacts) return res.status(400).json({ error: 'invalid contacts' });
  try {
    const updatedAt = Date.now();
    await usersCol().doc(req.authUid).update({
      contacts,
      contactsUpdatedAt: updatedAt,
    });
    return res.json({ contacts, updatedAt });
  } catch (err) {
    log('error', 'contacts', `Save failed: ${err.message}`);
    return res.status(500).json({ error: 'could not save contacts' });
  }
});

app.get('/api/privacy-settings', requireUserToken, async (req, res) => {
  try {
    const snap = await usersCol().doc(req.authUid).get();
    if (!snap.exists) return res.status(404).json({ error: 'account not found' });
    return res.json({ privacy: normalizePrivacy((snap.data() || {}).privacy) });
  } catch (err) {
    log('error', 'privacy', `Load failed: ${err.message}`);
    return res.status(500).json({ error: 'privacy settings unavailable' });
  }
});

app.post('/api/privacy-settings', privacyWriteLimiter, requireUserToken, async (req, res) => {
  const incoming = req.body && req.body.privacy;
  if (!incoming || typeof incoming !== 'object') {
    return res.status(400).json({ error: 'privacy settings required' });
  }
  const next = {};
  for (const key of Object.keys(DEFAULT_PRIVACY)) {
    if (typeof incoming[key] !== 'boolean') {
      return res.status(400).json({ error: `invalid value for ${key}` });
    }
    next[key] = incoming[key];
  }
  try {
    await usersCol().doc(req.authUid).update({
      privacy: next,
      updatedAt: FieldValue.serverTimestamp(),
    });
    recipientDirectory.loadedAt = 0;
    recordActivity(req.authUid, 'privacy-changed', req, deviceKeyFor(req, null), 'Privacy settings were updated').catch(() => {});
    return res.json({ privacy: next });
  } catch (err) {
    log('error', 'privacy', `Save failed: ${err.message}`);
    return res.status(500).json({ error: 'could not save privacy settings' });
  }
});

const phoneChangeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `uid:${req.authUid || ipKeyGenerator(req.ip)}`,
  message: { error: 'too many requests, please try again later' },
});

const PHONE_CHANGE_MAX_AUTH_AGE_S = 10 * 60;

function cleanNewPhone(raw) {
  const value = String(raw || '').trim().replace(/\s+/g, ' ');
  if (/^\+63 9\d{2} \d{3} \d{4}$/.test(value)) return value;
  const digits = value.replace(/\D/g, '');
  if (/^\+[\d\s().-]+$/.test(value) && !value.startsWith('+63') && digits.length >= 7 && digits.length <= 15) return value;
  return null;
}

const phoneTail = (phone) => String(phone || '').replace(/\D/g, '').slice(-9);

app.post('/api/change-phone', requireUserToken, phoneChangeLimiter, async (req, res) => {
  const phone = cleanNewPhone(req.body && req.body.phone);
  if (!phone) return res.status(400).json({ error: 'invalid-phone' });

  const authAge = Math.floor(Date.now() / 1000) - (req.authTime || 0);
  if (!req.authTime || authAge > PHONE_CHANGE_MAX_AUTH_AGE_S) {
    return res.status(403).json({ error: 'recent-verification-required' });
  }

  try {
    const userRef = usersCol().doc(req.authUid);
    const snap = await userRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'account not found' });
    const current = snap.data() || {};

    const newTail = phoneTail(phone);
    if (phoneTail(current.phone) === newTail) return res.status(400).json({ error: 'same-phone' });

    const all = await usersCol().select('phone').get();
    const taken = all.docs.some((d) => d.id !== req.authUid && phoneTail(d.data().phone) === newTail);
    if (taken) return res.status(409).json({ error: 'phone-in-use' });

    await userRef.update({
      phone,
      previousPhone: current.phone || null,
      phoneChangedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    recipientDirectory.loadedAt = 0;
    if (current.phone) clearPinFailures(current.phone);
    clearPinFailures(phone);

    recordActivity(req.authUid, 'phone-changed', req, deviceKeyFor(req, req.body && req.body.deviceId), 'Mobile number was changed').catch(() => {});
    if (current.phone) {
      sendSms(current.phone, 'OmniPay: The mobile number on your account was changed. If this was not you, contact support right away.').catch(() => {});
    }
    sendSms(phone, 'OmniPay: This number is now linked to your OmniPay account.').catch(() => {});

    return res.json({ ok: true, phone });
  } catch (err) {
    log('error', 'phone', `Change failed: ${err.message}`);
    return res.status(500).json({ error: 'could not change number' });
  }
});

const availabilityLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many requests, please try again later' },
});

const collapseName = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();

app.post('/api/check-availability', availabilityLimiter, async (req, res) => {
  const body = req.body || {};
  const email = String(body.email || '').trim().toLowerCase();
  const username = String(body.username || '').trim().toLowerCase();
  const tail = phoneTail(body.phone);
  const fullName = collapseName(`${body.firstName || ''} ${body.lastName || ''}`);
  if (!email || !username || !tail || !fullName) return res.status(400).json({ error: 'missing-fields' });

  try {
    const conflicts = new Set();
    const snap = await usersCol().select('phone', 'email', 'username', 'name', 'nameLower').get();
    snap.docs.forEach((d) => {
      const u = d.data() || {};
      if (phoneTail(u.phone) === tail) conflicts.add('phone');
      if (String(u.email || '').trim().toLowerCase() === email) conflicts.add('email');
      if (String(u.username || '').trim().toLowerCase() === username) conflicts.add('username');
      if (collapseName(u.nameLower || u.name) === fullName) conflicts.add('name');
    });

    try {
      await getAuth().getUserByEmail(email);
      conflicts.add('email');
    } catch (e) {
      if (!e || (e.code !== 'auth/user-not-found' && e.code !== 'auth/invalid-email')) throw e;
    }

    const lookup = await db.collection('usernames').doc(username).get();
    if (lookup.exists) conflicts.add('username');

    return res.json({ conflicts: ['phone', 'email', 'username', 'name'].filter((k) => conflicts.has(k)) });
  } catch (err) {
    log('error', 'register', `Availability check failed: ${err.message}`);
    return res.status(500).json({ error: 'could not check availability' });
  }
});

const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many requests, please try again later' },
});

const RESET_EMAIL_COOLDOWN_MS = 60 * 1000;
const resetEmailCooldowns = new Map();

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function resolveAppBaseUrl() {
  if (APP_BASE_URL) return APP_BASE_URL;
  if (ALLOWED_ORIGINS.length) return ALLOWED_ORIGINS[0].replace(/\/+$/, '');
  return '';
}

function buildResetEmail(link) {
  const safeLink = escapeHtml(link);
  const year = new Date().getFullYear();
  const text =
    'Reset your OmniPay password\n\n' +
    'We received a request to reset the password on your OmniPay account. ' +
    'Open the link below to choose a new password:\n\n' +
    `${link}\n\n` +
    'This link expires in 1 hour and can only be used once.\n' +
    'If you did not request this, you can safely ignore this email. Your password will not change.\n\n' +
    `(c) ${year} OmniPay`;
  const html =
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>@media only screen and (max-width:520px){.card{border-radius:18px !important}.pad{padding-left:20px !important;padding-right:20px !important}.hd{padding:28px 20px !important}}</style>' +
    '</head><body style="margin:0;padding:0;background:#eef3ff;">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#eef3ff;">Use this link to choose a new OmniPay password. It expires in 1 hour.</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef3ff" style="background:#eef3ff;">' +
    '<tr><td align="center" style="padding:32px 12px;font-family:Inter,\'Segoe UI\',Roboto,Arial,sans-serif;">' +
    '<table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border-radius:24px;overflow:hidden;border:1px solid #dbe5ff;">' +
    '<tr><td class="hd" align="center" bgcolor="#2563eb" style="padding:36px 28px 32px;background:#2563eb;background-image:linear-gradient(135deg,#4a86ff 0%,#1d4ed8 100%);">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" width="64" height="64" bgcolor="#ffffff" style="width:64px;height:64px;border-radius:32px;background:#ffffff;font-size:30px;line-height:64px;text-align:center;">&#128272;</td></tr></table>' +
    '<div style="margin-top:18px;font-size:28px;font-weight:800;letter-spacing:-0.5px;color:#ffffff;">OmniPay</div>' +
    '<div style="margin-top:6px;font-size:14px;color:#dbe7ff;">Password reset request</div>' +
    '</td></tr>' +
    '<tr><td class="pad" style="padding:34px 36px 8px;color:#1e293b;">' +
    '<div style="font-size:21px;font-weight:800;line-height:1.3;color:#0f172a;">Forgot your password?</div>' +
    '<p style="margin:12px 0 0;font-size:15px;line-height:1.7;color:#475569;">No worries. We received a request to reset the password on your OmniPay account. Tap the button below to choose a new one.</p>' +
    '</td></tr>' +
    '<tr><td class="pad" align="center" style="padding:26px 36px 8px;">' +
    `<a href="${safeLink}" target="_blank" style="display:block;padding:16px 20px;border-radius:16px;background:#2563eb;background-image:linear-gradient(135deg,#4a86ff 0%,#1d4ed8 100%);color:#ffffff;font-size:16px;font-weight:700;text-align:center;text-decoration:none;">Reset My Password &rarr;</a>` +
    '</td></tr>' +
    '<tr><td class="pad" style="padding:22px 36px 4px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td bgcolor="#eff6ff" style="padding:14px 16px;background:#eff6ff;border-left:4px solid #2563eb;border-radius:10px;font-size:13px;line-height:1.6;color:#1e40af;">' +
    '<strong>&#9201; Expires in 1 hour.</strong> For your security, this link works only once.</td>' +
    '</tr></table>' +
    '</td></tr>' +
    '<tr><td class="pad" style="padding:22px 36px 6px;">' +
    '<div style="font-size:12px;line-height:1.6;color:#64748b;">Button not working? Copy and paste this link into your browser:</div>' +
    `<div style="margin-top:6px;font-size:12px;line-height:1.6;word-break:break-all;"><a href="${safeLink}" target="_blank" style="color:#2563eb;text-decoration:underline;">${safeLink}</a></div>` +
    '</td></tr>' +
    '<tr><td class="pad" style="padding:22px 36px 30px;">' +
    '<div style="border-top:1px solid #e2e8f0;padding-top:18px;font-size:13px;line-height:1.7;color:#64748b;">' +
    '<strong style="color:#334155;">Didn\'t ask for this?</strong> You can safely ignore this email. Your password will stay the same and no changes will be made to your account.</div>' +
    '</td></tr>' +
    '<tr><td align="center" bgcolor="#f8fafc" style="padding:20px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.6;color:#94a3b8;">' +
    `&copy; ${year} OmniPay. All rights reserved.<br>This is an automated message, please do not reply.` +
    '</td></tr>' +
    '</table></td></tr></table></body></html>';
  return { subject: 'Reset your OmniPay password', text, html };
}

app.post('/api/forgot-password', forgotPasswordLimiter, async (req, res) => {
  log('info', 'mail', 'Password reset request received.');
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'invalid-email' });
  }
  if (!MAIL_ENABLED) {
    log('warn', 'mail', 'Reset email requested but SMTP is not configured (SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM).');
    return res.status(503).json({ error: 'email-not-configured' });
  }

  const last = resetEmailCooldowns.get(email) || 0;
  if (Date.now() - last < RESET_EMAIL_COOLDOWN_MS) {
    return res.json({ ok: true });
  }
  resetEmailCooldowns.set(email, Date.now());
  for (const [key, at] of resetEmailCooldowns) {
    if (Date.now() - at > RESET_EMAIL_COOLDOWN_MS) resetEmailCooldowns.delete(key);
  }

  try {
    let firebaseLink = null;
    try {
      firebaseLink = await getAuth().generatePasswordResetLink(email);
    } catch (err) {
      const noLink = err && /Unable to create the email action link/i.test(String(err.message));
      if (!err || (err.code !== 'auth/user-not-found' && err.code !== 'auth/invalid-email' && !noLink)) throw err;
      try {
        await getAuth().getUserByEmail(email);
        log('error', 'mail', 'This email EXISTS in Firebase Authentication, but Firebase still could not create a reset link. Check the service account role (Firebase Authentication Admin) and that the Identity Toolkit API is enabled.');
      } catch (lookupErr) {
        if (lookupErr && lookupErr.code === 'auth/user-not-found') {
          log('warn', 'mail', 'Confirmed: no Firebase Authentication account uses this email. Use the exact email listed in Firebase Console -> Authentication -> Users.');
        } else {
          log('error', 'mail', `Could not check the account (${(lookupErr && lookupErr.code) || 'unknown'}): ${lookupErr && lookupErr.message}. This usually means the service account lacks permission or the project does not match.`);
        }
      }
    }

    if (firebaseLink) {
      let link = firebaseLink;
      const base = resolveAppBaseUrl();
      if (base) {
        const oobCode = new URL(firebaseLink).searchParams.get('oobCode');
        if (oobCode) link = `${base}/?mode=resetPassword&oobCode=${encodeURIComponent(oobCode)}`;
      }
      const message = buildResetEmail(link);
      await mailTransport.sendMail({
        from: MAIL_FROM,
        to: email,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      log('ok', 'mail', 'Password reset email sent.');
    } else {
      log('info', 'mail', 'Password reset requested for an unregistered email; nothing sent.');
    }
    return res.json({ ok: true });
  } catch (err) {
    resetEmailCooldowns.delete(email);
    log('error', 'mail', `Password reset email failed: ${err.message}`);
    return res.status(502).json({ error: 'email-send-failed' });
  }
});

const forgotUsernameLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many requests, please try again later' },
});

const USERNAME_EMAIL_COOLDOWN_MS = 60 * 1000;
const usernameEmailCooldowns = new Map();

function buildUsernameEmail(username, signInLink) {
  const safeUser = escapeHtml(username);
  const year = new Date().getFullYear();
  const text =
    'Your OmniPay username\n\n' +
    'We received a request to recover the username on your OmniPay account.\n\n' +
    `Your username is: ${username}\n\n` +
    (signInLink ? `Sign in here: ${signInLink}\n\n` : '') +
    'If you did not request this, you can safely ignore this email. Nothing on your account has changed.\n\n' +
    `(c) ${year} OmniPay`;
  const button = signInLink
    ? '<tr><td class="pad" align="center" style="padding:6px 36px 8px;">' +
      `<a href="${escapeHtml(signInLink)}" target="_blank" style="display:block;padding:16px 20px;border-radius:16px;background:#2563eb;background-image:linear-gradient(135deg,#4a86ff 0%,#1d4ed8 100%);color:#ffffff;font-size:16px;font-weight:700;text-align:center;text-decoration:none;">Go to Sign In &rarr;</a>` +
      '</td></tr>'
    : '';
  const html =
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>@media only screen and (max-width:520px){.card{border-radius:18px !important}.pad{padding-left:20px !important;padding-right:20px !important}.hd{padding:28px 20px !important}}</style>' +
    '</head><body style="margin:0;padding:0;background:#eef3ff;">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#eef3ff;">Here is the username on your OmniPay account.</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef3ff" style="background:#eef3ff;">' +
    '<tr><td align="center" style="padding:32px 12px;font-family:Inter,\'Segoe UI\',Roboto,Arial,sans-serif;">' +
    '<table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border-radius:24px;overflow:hidden;border:1px solid #dbe5ff;">' +
    '<tr><td class="hd" align="center" bgcolor="#2563eb" style="padding:36px 28px 32px;background:#2563eb;background-image:linear-gradient(135deg,#4a86ff 0%,#1d4ed8 100%);">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" width="64" height="64" bgcolor="#ffffff" style="width:64px;height:64px;border-radius:32px;background:#ffffff;font-size:30px;line-height:64px;text-align:center;">&#128100;</td></tr></table>' +
    '<div style="margin-top:18px;font-size:28px;font-weight:800;letter-spacing:-0.5px;color:#ffffff;">OmniPay</div>' +
    '<div style="margin-top:6px;font-size:14px;color:#dbe7ff;">Username recovery</div>' +
    '</td></tr>' +
    '<tr><td class="pad" style="padding:34px 36px 8px;color:#1e293b;">' +
    '<div style="font-size:21px;font-weight:800;line-height:1.3;color:#0f172a;">Forgot your username?</div>' +
    '<p style="margin:12px 0 0;font-size:15px;line-height:1.7;color:#475569;">No worries. Here is the username linked to this email address.</p>' +
    '</td></tr>' +
    '<tr><td class="pad" style="padding:22px 36px 8px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td align="center" bgcolor="#eff6ff" style="padding:20px 16px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:14px;">' +
    '<div style="font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#64748b;">Your username</div>' +
    `<div style="margin-top:8px;font-size:24px;font-weight:800;color:#1d4ed8;word-break:break-all;">${safeUser}</div>` +
    '</td></tr></table>' +
    '</td></tr>' +
    button +
    '<tr><td class="pad" style="padding:22px 36px 30px;">' +
    '<div style="border-top:1px solid #e2e8f0;padding-top:18px;font-size:13px;line-height:1.7;color:#64748b;">' +
    '<strong style="color:#334155;">Didn\'t ask for this?</strong> You can safely ignore this email. Nothing on your account has changed.</div>' +
    '</td></tr>' +
    '<tr><td align="center" bgcolor="#f8fafc" style="padding:20px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.6;color:#94a3b8;">' +
    `&copy; ${year} OmniPay. All rights reserved.<br>This is an automated message, please do not reply.` +
    '</td></tr>' +
    '</table></td></tr></table></body></html>';
  return { subject: 'Your OmniPay username', text, html };
}

app.post('/api/forgot-username', forgotUsernameLimiter, async (req, res) => {
  log('info', 'mail', 'Username recovery request received.');
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'invalid-email' });
  }
  if (!MAIL_ENABLED) {
    log('warn', 'mail', 'Username recovery requested but SMTP is not configured (SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM).');
    return res.status(503).json({ error: 'email-not-configured' });
  }

  const last = usernameEmailCooldowns.get(email) || 0;
  if (Date.now() - last < USERNAME_EMAIL_COOLDOWN_MS) {
    return res.json({ ok: true });
  }
  usernameEmailCooldowns.set(email, Date.now());
  for (const [key, at] of usernameEmailCooldowns) {
    if (Date.now() - at > USERNAME_EMAIL_COOLDOWN_MS) usernameEmailCooldowns.delete(key);
  }

  try {
    let uid = null;
    try {
      const record = await getAuth().getUserByEmail(email);
      uid = record.uid;
    } catch (err) {
      if (!err || (err.code !== 'auth/user-not-found' && err.code !== 'auth/invalid-email')) throw err;
    }

    let username = '';
    if (uid) {
      const snap = await usersCol().doc(uid).get();
      if (snap.exists) username = String((snap.data() || {}).username || '').trim();
    }

    if (username) {
      const base = resolveAppBaseUrl();
      const message = buildUsernameEmail(username, base || '');
      await mailTransport.sendMail({
        from: MAIL_FROM,
        to: email,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      log('ok', 'mail', 'Username recovery email sent.');
    } else {
      log('info', 'mail', 'Username recovery requested for an unregistered email; nothing sent.');
    }
    return res.json({ ok: true });
  } catch (err) {
    usernameEmailCooldowns.delete(email);
    log('error', 'mail', `Username recovery email failed: ${err.message}`);
    return res.status(502).json({ error: 'email-send-failed' });
  }
});

const ACTIVITY_MAX_DEVICES = 10;
const ACTIVITY_LIST_LIMIT = 50;
const ACTIVITY_MERGED_LIMIT = 60;
const ACTIVITY_CLIENT_TYPES = new Set(['password-changed', 'profile-updated', 'logout']);
const PAYMENT_DONE_STATUSES = new Set(['settled', 'confirmed']);
const PAYMENT_REJECTED_STATUSES = new Set(['validation_failed', 'failed']);
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

let geoLookup = null;
try {
  geoLookup = require('geoip-lite').lookup;
} catch (_) {
  geoLookup = null;
}

const activityLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `uid:${req.authUid || ipKeyGenerator(req.ip)}`,
  message: { error: 'too many requests, please try again later' },
});

function describeDevice(userAgent) {
  const ua = String(userAgent || '');
  let os = 'Unknown device';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'Firefox';
  else if (/Chrome|CriOS/i.test(ua)) browser = 'Chrome';
  else if (/Safari/i.test(ua)) browser = 'Safari';
  return `${browser} on ${os}`;
}

function deviceKeyFor(req, rawId) {
  const seed = DEVICE_ID_PATTERN.test(String(rawId || ''))
    ? `id:${rawId}`
    : `ua:${describeDevice(req.headers['user-agent'])}`;
  return crypto.createHash('sha256').update(seed).digest('hex').slice(0, 32);
}

function maskIp(ip) {
  const value = String(ip || '').replace(/^::ffff:/, '');
  if (!value) return null;
  if (value.includes(':')) return `${value.split(':').slice(0, 2).join(':')}::`;
  const parts = value.split('.');
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.•••.•••` : null;
}

function safeHeader(req, name) {
  const raw = req.headers[name];
  if (!raw) return '';
  try {
    return decodeURIComponent(String(raw)).slice(0, 60);
  } catch (_) {
    return String(raw).slice(0, 60);
  }
}

function approximateLocation(req) {
  let city = safeHeader(req, 'x-vercel-ip-city') || safeHeader(req, 'x-appengine-city');
  let country = safeHeader(req, 'cf-ipcountry') || safeHeader(req, 'x-vercel-ip-country') || safeHeader(req, 'x-appengine-country');
  if (!city && !country && geoLookup) {
    const found = geoLookup(String(req.ip || '').replace(/^::ffff:/, ''));
    if (found) {
      city = found.city || '';
      country = found.country || '';
    }
  }
  return [city, country].filter(Boolean).join(', ') || 'Location unavailable';
}

async function recordActivity(uid, type, req, deviceKey, detail) {
  await usersCol().doc(uid).collection('activity').add({
    type,
    device: describeDevice(req.headers['user-agent']),
    deviceKey: deviceKey || null,
    location: approximateLocation(req),
    ip: maskIp(req.ip),
    detail: detail || null,
    createdAt: FieldValue.serverTimestamp(),
  });
}

function mapActivity(doc, currentKey) {
  const d = doc.data();
  const created = d.createdAt && typeof d.createdAt.toMillis === 'function' ? d.createdAt.toMillis() : 0;
  return {
    id: doc.id,
    type: d.type || 'login',
    device: d.device || 'Unknown device',
    location: d.location || 'Location unavailable',
    ip: d.ip || null,
    detail: d.detail || null,
    thisDevice: !!currentKey && d.deviceKey === currentKey,
    createdAt: created,
  };
}

app.post('/api/activity/login', requireUserToken, activityLimiter, async (req, res) => {
  const uid = req.authUid;
  try {
    const userRef = usersCol().doc(uid);
    const snap = await userRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'account not found' });
    const user = snap.data() || {};

    const deviceKey = deviceKeyFor(req, req.body && req.body.deviceId);
    const label = describeDevice(req.headers['user-agent']);
    const now = Date.now();
    const known = Array.isArray(user.knownDevices) ? user.knownDevices.filter((d) => d && d.id) : [];
    const existing = known.find((d) => d.id === deviceKey);
    const isNewDevice = !existing && known.length > 0;

    const currentWallet = String(user.walletPublic || '').trim();
    const previousWallet = String(user.lastKnownWalletPublic || '').trim();
    const keyChanged = !!previousWallet && !!currentWallet && previousWallet !== currentWallet;

    const nextKnown = existing
      ? known.map((d) => (d.id === deviceKey ? { ...d, label, lastSeen: now } : d))
      : [...known, { id: deviceKey, label, firstSeen: now, lastSeen: now }];
    nextKnown.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));

    const fields = {
      knownDevices: nextKnown.slice(0, ACTIVITY_MAX_DEVICES),
      lastLoginAt: FieldValue.serverTimestamp(),
    };
    if (currentWallet) fields.lastKnownWalletPublic = currentWallet;
    await userRef.update(fields);

    await recordActivity(uid, isNewDevice ? 'new-device' : 'login', req, deviceKey);
    if (keyChanged) await recordActivity(uid, 'key-changed', req, deviceKey, 'Wallet signing key was updated');

    const location = approximateLocation(req);
    const alerts = [];
    if (isNewDevice) alerts.push({ type: 'new-device', device: label, location });
    if (keyChanged) alerts.push({ type: 'key-changed', device: label, location });
    return res.json({ alerts });
  } catch (err) {
    log('error', 'activity', `Login record failed: ${err.message}`);
    return res.status(500).json({ error: 'could not record activity' });
  }
});

app.post('/api/activity/event', requireUserToken, activityLimiter, async (req, res) => {
  const type = String((req.body && req.body.type) || '');
  if (!ACTIVITY_CLIENT_TYPES.has(type)) return res.status(400).json({ error: 'invalid event type' });
  try {
    await recordActivity(req.authUid, type, req, deviceKeyFor(req, req.body && req.body.deviceId));
    return res.json({ ok: true });
  } catch (err) {
    log('error', 'activity', `Event record failed: ${err.message}`);
    return res.status(500).json({ error: 'could not record activity' });
  }
});

function mapPaymentActivity(doc) {
  const t = mapMyTransaction(doc);
  let type = 'payment-pending';
  if (PAYMENT_DONE_STATUSES.has(t.status)) type = 'payment-sent';
  else if (PAYMENT_REJECTED_STATUSES.has(t.status)) type = 'payment-rejected';
  const failure = t.statusHistory.filter((h) => h.detail).pop();
  return {
    id: `tx-${t.id}`,
    type,
    amount: t.amount,
    recipient: t.recipient,
    channel: t.channel,
    txHash: t.txHash,
    detail: type === 'payment-rejected' && failure ? failure.detail : null,
    createdAt: t.createdAt,
  };
}

app.get('/api/activity', requireUserToken, activityLimiter, async (req, res) => {
  try {
    const currentKey = deviceKeyFor(req, req.query && req.query.deviceId);
    const [eventsSnap, userSnap, paymentsSnap] = await Promise.all([
      usersCol().doc(req.authUid).collection('activity').orderBy('createdAt', 'desc').limit(ACTIVITY_LIST_LIMIT).get(),
      usersCol().doc(req.authUid).get(),
      relayTransactionsCol().where('senderId', '==', req.authUid).limit(100).get(),
    ]);
    const user = userSnap.exists ? userSnap.data() || {} : {};
    const devices = (Array.isArray(user.knownDevices) ? user.knownDevices : [])
      .filter((d) => d && d.id)
      .map((d) => ({
        label: d.label || 'Unknown device',
        firstSeen: d.firstSeen || 0,
        lastSeen: d.lastSeen || 0,
        thisDevice: d.id === currentKey,
      }))
      .sort((a, b) => b.lastSeen - a.lastSeen);
    const events = eventsSnap.docs
      .map((doc) => mapActivity(doc, currentKey))
      .concat(paymentsSnap.docs.map(mapPaymentActivity))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, ACTIVITY_MERGED_LIMIT);
    return res.json({ events, devices });
  } catch (err) {
    log('error', 'activity', `Load failed: ${err.message}`);
    return res.status(500).json({ error: 'activity unavailable' });
  }
});

const monitoringLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `uid:${req.authUid || ipKeyGenerator(req.ip)}`,
  message: { error: 'too many requests, please try again later' },
});

function mapMyTransaction(doc) {
  const d = doc.data();
  const created = d.createdAt && typeof d.createdAt.toMillis === 'function' ? d.createdAt.toMillis() : 0;
  const sv = d.signatureValidation;
  return {
    id: doc.id,
    channel: d.channel || null,
    recipient: d.recipient || null,
    amount: d.amount != null ? Number(d.amount) : null,
    status: d.status || null,
    statusHistory: Array.isArray(d.statusHistory)
      ? d.statusHistory.map((h) => ({ status: h.status, at: h.at, detail: h.detail || null }))
      : [],
    signatureValidation: sv ? { result: sv.result || null, reason: sv.reason || null } : null,
    txHash: d.txHash || null,
    sorobanTxHash: d.sorobanTxHash || null,
    createdAt: created,
  };
}

function mapMyTransactionSnapshot(snap) {
  const transactions = snap.docs.map(mapMyTransaction);
  transactions.sort((a, b) => b.createdAt - a.createdAt);
  return transactions;
}

app.get('/api/my-transactions', requireUserToken, monitoringLimiter, async (req, res) => {
  try {
    const snap = await relayTransactionsCol().where('senderId', '==', req.authUid).limit(200).get();
    return res.json({ transactions: mapMyTransactionSnapshot(snap) });
  } catch (err) {
    log('error', 'monitoring', `Load failed: ${err.message}`);
    return res.status(500).json({ error: 'could not load transactions' });
  }
});

const MY_STREAM_MAX_PER_USER = 3;
const MY_STREAM_MAX_AGE_MS = 50 * 60 * 1000;
const MY_STREAM_HEARTBEAT_MS = 25 * 1000;
const myStreamCounts = new Map();

app.get('/api/my-transactions/stream', requireUserToken, (req, res) => {
  const uid = req.authUid;
  const open = myStreamCounts.get(uid) || 0;
  if (open >= MY_STREAM_MAX_PER_USER) {
    return res.status(429).json({ error: 'too many open streams' });
  }
  myStreamCounts.set(uid, open + 1);

  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 5000\n\n');

  let closed = false;
  let unsubscribe = null;
  let heartbeat = null;
  let maxAge = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    clearTimeout(maxAge);
    if (typeof unsubscribe === 'function') unsubscribe();
    const left = (myStreamCounts.get(uid) || 1) - 1;
    if (left > 0) myStreamCounts.set(uid, left);
    else myStreamCounts.delete(uid);
    res.end();
  };

  try {
    unsubscribe = relayTransactionsCol()
      .where('senderId', '==', uid)
      .limit(200)
      .onSnapshot(
        (snap) => {
          if (closed) return;
          res.write(`data: ${JSON.stringify({ transactions: mapMyTransactionSnapshot(snap) })}\n\n`);
        },
        (err) => {
          log('error', 'monitoring', `Stream failed: ${err.message}`);
          cleanup();
        }
      );
  } catch (err) {
    log('error', 'monitoring', `Stream setup failed: ${err.message}`);
    cleanup();
    return;
  }

  heartbeat = setInterval(() => {
    if (!closed) res.write(': ping\n\n');
  }, MY_STREAM_HEARTBEAT_MS);
  maxAge = setTimeout(cleanup, MY_STREAM_MAX_AGE_MS);
  req.on('close', cleanup);
});

app.post('/webhook/sms-received', async (req, res) => {
  log('info', 'webhook', `Request received from ${req.ip}`);

  if (!verifyWebhookSignature(req.rawBody, req.headers)) {
    log('warn', 'webhook', 'Rejected: bad or missing signature');
    return res.status(401).json({ error: 'invalid signature' });
  }

  const { event, payload } = req.body || {};
  if (event !== 'sms:received' || !payload) {
    log('info', 'webhook', `Ignored event: ${event || 'unknown'}`);
    return res.status(200).json({ ignored: true });
  }

  const senderPhone = payload.sender || payload.phoneNumber;
  const message = payload.message;
  if (!senderPhone || !message) {
    log('warn', 'webhook', 'Rejected: missing sender/message');
    return res.status(400).json({ error: 'missing sender/message' });
  }
  if (!/^\+?\d{7,15}$/.test(String(senderPhone).replace(/[\s-]/g, ''))) {
    log('info', 'webhook', `Ignored non-phone sender: ${senderPhone}`);
    return res.status(200).json({ ignored: true });
  }
  log('ok', 'webhook', `SMS received from ${senderPhone}`);
  const eventKey = buildSmsEventKey(senderPhone, message, payload);
  log('info', 'webhook', `key=${eventKey.slice(0, 20)} id=${payload.id || payload.messageId || '-'} webhookId=${(req.body && req.body.webhookId) || '-'}`);
  res.status(200).json({ received: true });

  handleIncomingSms(senderPhone, message, eventKey).catch((err) => {
    console.error('[handleIncomingSms] unhandled error:', err);
  });
});
function matchesAmount(xdrAmount, expectedAmount) {
  const parsed = Number(xdrAmount);
  if (!Number.isFinite(parsed)) return false;
  return Math.abs(parsed - expectedAmount) < 1e-7;
}

function crossCheckSignedXdr({ tx, senderPublicKey, recipientPublicKey, amount }) {
  if (!tx || !Array.isArray(tx.operations) || tx.operations.length !== 1) {
    return { ok: false, reason: 'unexpected-operation-count' };
  }
  const op = tx.operations[0];
  if (op.type !== 'payment') {
    return { ok: false, reason: 'not-a-payment-operation' };
  }
  if (op.asset && typeof op.asset.isNative === 'function' && !op.asset.isNative()) {
    return { ok: false, reason: 'unexpected-asset' };
  }
  const opSource = op.source || tx.source;
  if (!senderPublicKey || opSource !== senderPublicKey) {
    return { ok: false, reason: 'sender-mismatch' };
  }
  if (!recipientPublicKey || op.destination !== recipientPublicKey) {
    return { ok: false, reason: 'recipient-mismatch' };
  }
  if (!matchesAmount(op.amount, amount)) {
    return { ok: false, reason: 'amount-mismatch' };
  }
  return { ok: true };
}

app.post('/api/submit-payment', (req, res, next) => sep10SubmitGate(req, res, next), paymentEndpointLimiter, async (req, res) => {
  const { senderId, recipientId, amount, signedXdr } = req.body || {};

  if (!senderId || !recipientId || !signedXdr) {
    return res.status(400).json({ error: 'missing required fields' });
  }
  const amountResult = parseStrictAmount(amount);
  if (!amountResult.ok) {
    return res.status(400).json({ error: 'invalid amount', reason: amountResult.reason });
  }
  const amt = amountResult.amount;

  const relayId = await createRelayRecord({
    channel: 'web',
    senderId,
    recipient: recipientId,
    amount: amt,
  });

  let tx;
  try {
    tx = StellarSdk.TransactionBuilder.fromXDR(signedXdr, NETWORK_PASSPHRASE);
  } catch (err) {
    await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'malformed-transaction' });
    return res.status(400).json({ error: 'malformed transaction', relayId });
  }

  const senderDoc = await usersCol().doc(String(senderId)).get();
  if (!senderDoc.exists) {
    await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'sender-not-found' });
    return res.status(404).json({ error: 'sender not found', relayId });
  }
  const senderRecord = senderDoc.data();

  if (!sep10.sessionMatches(req, senderRecord.walletPublic)) {
    await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'wallet-session-mismatch' });
    return res.status(403).json({ error: 'wallet session does not match the sender', relayId });
  }

  const recipientRecord = await findRecipient(String(recipientId));
  if (!recipientRecord || !recipientRecord.walletPublic) {
    await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'recipient-not-found' });
    return res.status(404).json({ error: 'recipient not found', relayId });
  }

  const crossCheck = crossCheckSignedXdr({
    tx,
    senderPublicKey: senderRecord.walletPublic,
    recipientPublicKey: recipientRecord.walletPublic,
    amount: amt,
  });
  if (!crossCheck.ok) {
    log('warn', 'api/submit-payment', `Signed XDR rejected: ${crossCheck.reason} (sender: ${senderId})`);
    await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: `xdr-mismatch:${crossCheck.reason}` });
    return res.status(400).json({ error: 'signed transaction does not match request', reason: crossCheck.reason, relayId });
  }

  await updateRelayStatus(relayId, RELAY_STATUS.VALIDATED);

  try {
    await updateRelayStatus(relayId, RELAY_STATUS.SUBMITTED);
    const result = await withHorizonRetry(() => horizon.submitTransaction(tx));

    await updateRelayStatus(relayId, RELAY_STATUS.CONFIRMED, { txHash: result.hash });
    await updateRelayStatus(relayId, RELAY_STATUS.SETTLED);

    return res.json({ ok: true, txHash: result.hash, relayId });
  } catch (err) {
    const extras = (err.response && err.response.data && err.response.data.extras) || {};
    const detail = (extras.result_codes && extras.result_codes.transaction) || err.message || 'submit-failed';
    log('error', 'api/submit-payment', `Failed: ${detail}`);
    await updateRelayStatus(relayId, RELAY_STATUS.FAILED, { detail });
    return res.status(502).json({ error: 'payment submission failed', detail, relayId });
  }
});

async function notifyAppPayment({ sender, recipient, amount, result }) {
  if (String(process.env.APP_PAYMENT_SMS || 'true').toLowerCase() === 'false') return;
  const senderName = sender.username || sender.id;
  const recipientName = recipient.username || recipient.id;
  const fmt = (n) => (Number.isFinite(Number(n)) ? Number(n).toFixed(4) : 'n/a');
  try {
    if (sender.phone) {
      await sendSms(
        sender.phone,
        `OmniPay: Sent ${amount} ${ASSET_LABEL} to ${recipientName}. New balance: ${fmt(result.newSenderBal)} ${ASSET_LABEL}.\nTX: ${String(result.txHash)}`
      );
    }
    if (recipient.phone) {
      await sendSms(
        recipient.phone,
        `OmniPay: You received ${amount} ${ASSET_LABEL} from ${senderName}. New balance: ${fmt(result.newRecipientBal)} ${ASSET_LABEL}.`
      );
    }
  } catch (err) {
    log('error', 'sms', `Payment confirmation SMS failed: ${err.message}`);
  }
}

app.post('/api/send', paymentEndpointLimiter, async (req, res) => {
  const { senderId, recipientId, amount, timestamp, nonce, requestId, signature, pin } = req.body || {};

  if (!senderId || !recipientId || !timestamp || !nonce || !requestId || !signature) {
    return res.status(400).json({ error: 'missing required authenticated-payload fields' });
  }
  const amountResult = parseStrictAmount(amount);
  if (!amountResult.ok) {
    return res.status(400).json({ error: 'invalid amount', reason: amountResult.reason });
  }
  const amt = amountResult.amount;
  if (!isValidPin(pin)) {
    return res.status(400).json({ error: 'missing or invalid pin' });
  }

  const relayId = await createRelayRecord({
    channel: 'api',
    senderId,
    recipient: recipientId,
    amount: amt,
  });

  const senderDoc = await usersCol().doc(String(senderId)).get();
  if (!senderDoc.exists) {
    await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'unknown-sender' });
    return res.status(401).json({ error: 'unauthorized sender', relayId });
  }
  const sender = { id: senderDoc.id, ...senderDoc.data() };

  const signingKey = getRegisteredSigningKey(sender);
  if (!signingKey) {
    log('warn', 'api/send', `No registered signing key (sender: ${senderId})`);
    await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'no-registered-signing-key' });
    return res.status(401).json({ error: 'unauthorized sender', relayId });
  }

  const verifyResult = verifySignature({
    senderId,
    recipientId,
    amount: amt,
    timestamp,
    nonce,
    requestId,
    signature,
    senderPublicKey: signingKey,
  });
  if (!verifyResult.ok) {
    log('warn', 'api/send', `Signature rejected: ${verifyResult.reason} (sender: ${senderId})`);
    await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: `bad-signature:${verifyResult.reason}` });
    return res.status(401).json({ error: 'invalid signature', reason: verifyResult.reason, relayId });
  }

  const claim = await claimSignedRequest(requestId, nonce, senderId, { channel: 'api', relayId });
  if (!claim.claimed) {
    await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: claim.reason || 'claim-error' });
    let status = 500;
    if (['duplicate-request', 'nonce-reused'].includes(claim.reason)) status = 409;
    else if (['invalid-requestid', 'invalid-nonce'].includes(claim.reason)) status = 400;
    const replayed = ['duplicate-request', 'nonce-reused'].includes(claim.reason);
    return res.status(status).json({
      error: claim.reason || 'could not process request',
      previousStatus: claim.previousStatus || undefined,
      originalTxHash: replayed ? claim.originalTxHash || null : undefined,
      settlementCreated: replayed ? false : undefined,
      relayId,
    });
  }

  try {
    const lockKey = sender.phone || sender.id;
    if (isPinLocked(lockKey)) {
      await finishSignedRequest(requestId, 'rejected');
      await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'pin-locked' });
      return res.status(423).json({ error: 'too many wrong PIN attempts, try again later', relayId });
    }
    if (!sender.smsPinHash || !sender.smsPinSalt) {
      await finishSignedRequest(requestId, 'rejected');
      await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'wallet-not-setup' });
      return res.status(400).json({ error: 'wallet not set up for signed payments — log in to the app once', relayId });
    }

    if (!verifyPinHash(pin, sender.smsPinHash, sender.smsPinSalt)) {
      registerPinFailure(lockKey);
      await logEvent(sender.id, '❌', 'Signed API payment blocked: incorrect PIN', 'error');
      await finishSignedRequest(requestId, 'rejected');
      await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'incorrect-pin' });
      return res.status(401).json({ error: 'incorrect pin', relayId });
    }
    clearPinFailures(lockKey);
    const recipient = await findRecipient(String(recipientId));
    if (!recipient || !recipient.walletPublic) {
      await finishSignedRequest(requestId, 'rejected');
      await updateRelayStatus(relayId, RELAY_STATUS.VALIDATION_FAILED, { detail: 'recipient-not-found' });
      return res.status(404).json({ error: 'recipient not found', relayId });
    }

    const result = await executeSend({ sender, recipient, amount: amt, mode: 'api', relayId, requestId });
    if (result.queued) {
      await finishSignedRequest(requestId, 'queued', { detail: result.detail });
      return res.status(202).json({ ok: false, error: 'queued', queued: true, status: 'queued', detail: result.detail, relayId });
    }
    if (!result.ok) {
      await finishSignedRequest(requestId, REJECTED_SEND_CODES.includes(result.code) ? 'rejected' : 'failed', { detail: result.code });
      return res.status(422).json({ error: result.code, detail: result.detail, relayId });
    }

    await finishSignedRequest(requestId, 'processed', { txHash: result.txHash, sorobanTxHash: result.sorobanTxHash });
    notifyAppPayment({ sender, recipient, amount: amt, result });
    return res.json({
      ok: true,
      txHash: result.txHash,
      sorobanTxHash: result.sorobanTxHash || null,
      newSenderBalance: result.newSenderBal,
      relayId,
    });
  } catch (err) {
    console.error('[api/send] unhandled error:', err);
    await finishSignedRequest(requestId, 'failed', { detail: 'internal-error' });
    await updateRelayStatus(relayId, RELAY_STATUS.FAILED, { detail: 'internal-error' });
    return res.status(500).json({ error: 'internal error', relayId });
  }
});
const sep10HomeDomain = (process.env.SEP10_HOME_DOMAIN || '').trim()
  || (() => {
    try {
      return new URL(resolveAppBaseUrl() || 'https://omnipay.website').host;
    } catch (err) {
      return 'omnipay.website';
    }
  })();
const sep10 = createSep10({
  StellarSdk,
  signingSecret: (process.env.SEP10_SIGNING_SECRET || '').trim(),
  jwtSecret: (process.env.SEP10_JWT_SECRET || '').trim(),
  homeDomain: sep10HomeDomain,
  networkPassphrase: NETWORK_PASSPHRASE,
});
const sep10RequiredForSubmit = String(process.env.SEP10_REQUIRE_SUBMIT_PAYMENT || 'true').trim().toLowerCase() !== 'false';
const sep10SubmitGate = sep10.requireWalletSessionWhen(sep10RequiredForSubmit);
const sep10Limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many requests, please try again later' },
});
function sep10Cors(_req, res, next) {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Cache-Control': 'no-store',
  });
  next();
}
app.options('/auth', sep10Cors, (_req, res) => res.sendStatus(204));
app.get('/auth', sep10Cors, sep10Limiter, (req, res) => {
  if (!sep10.enabled) return res.status(503).json({ error: 'sep10-disabled' });
  try {
    return res.json(sep10.createChallenge(String(req.query.account || '')));
  } catch (err) {
    return res.status(err.code === 'invalid-account' ? 400 : 500).json({ error: err.code || 'internal error' });
  }
});
app.post('/auth', sep10Cors, sep10Limiter, express.json({ limit: '20kb' }), express.urlencoded({ extended: false, limit: '20kb' }), (req, res) => {
  if (!sep10.enabled) return res.status(503).json({ error: 'sep10-disabled' });
  try {
    const result = sep10.redeemChallenge((req.body || {}).transaction);
    log('ok', 'sep10', `Session issued for ${result.claims.sub.slice(0, 8)}...`);
    return res.json({ token: result.token });
  } catch (err) {
    log('warn', 'sep10', `Challenge rejected: ${err.code || err.message}`);
    return res.status(400).json({ error: err.code || 'internal error' });
  }
});

const signedPayments = createSignedPayments({
  StellarSdk,
  settlement: settlementV2,
  verifySignatureV2,
  networkPassphrase: NETWORK_PASSPHRASE,
  contractId: SOROBAN_V2_CONTRACT_ID,
  getUser: async (uid) => {
    const doc = await usersCol().doc(String(uid)).get();
    return doc.exists ? { id: doc.id, ...doc.data() } : null;
  },
  findRecipient,
  parseStrictAmount,
  createRelayRecord,
  updateRelayStatus,
  validationFailedStatus: RELAY_STATUS.VALIDATION_FAILED,
  executeSend,
  isSignerEnabled: isSettlementSignerEnabled,
  walletSessionRequired: sep10.enabled,
  log,
});
app.post('/api/wallet/register-key', requireUserToken, sep10.requireWalletSession, paymentEndpointLimiter, signedPayments.registerKey);
app.post('/api/send-signed', requireUserToken, sep10.requireWalletSession, paymentEndpointLimiter, signedPayments.sendSigned);

const settlementPreviewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `uid:${req.authUid || ipKeyGenerator(req.ip)}`,
  message: { error: 'too many requests, please try again later' },
});

app.post('/api/settlement-preview', requireUserToken, settlementPreviewLimiter, async (req, res) => {
  if (!settlementV2) return res.status(503).json({ error: 'preview-unavailable' });
  const { recipientId, amount } = req.body || {};
  if (!recipientId) return res.status(400).json({ error: 'missing required fields' });
  const amountResult = parseStrictAmount(amount);
  if (!amountResult.ok) return res.status(400).json({ error: 'invalid amount', reason: amountResult.reason });
  try {
    const senderDoc = await usersCol().doc(req.authUid).get();
    if (!senderDoc.exists) return res.status(404).json({ error: 'account not found' });
    const sender = { id: senderDoc.id, ...senderDoc.data() };
    if (!sender.walletPublic) return res.status(400).json({ error: 'wallet-not-setup' });
    const recipient = await findRecipient(String(recipientId));
    if (!recipient || !recipient.walletPublic) return res.status(404).json({ error: 'recipient not found' });
    if (recipient.id === sender.id) return res.json({ ok: false, code: 'self-send' });
    if ((sender.xlmBalance || 0) < amountResult.amount) return res.json({ ok: false, code: 'insufficient-balance' });
    const preview = await settlementV2.preview({
      requestId: crypto.randomBytes(16).toString('hex'),
      from: sender.walletPublic,
      to: recipient.walletPublic,
      amount: amountResult.amount,
    });
    return res.json(preview);
  } catch (err) {
    log('error', 'settlement', `Preview failed: ${err.message}`);
    return res.status(502).json({ error: 'preview-failed' });
  }
});
app.post('/dev/simulate-sms', async (req, res) => {
  const ip = req.socket.remoteAddress || '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) {
    return res.status(403).json({ error: 'dev endpoint is localhost-only' });
  }
  const { sender, message } = req.body || {};
  if (!sender || !message) return res.status(400).json({ error: 'sender and message required' });
  try {
    const eventKey = `dev-${crypto.randomBytes(16).toString('hex')}`;
    await handleIncomingSms(sender, message, eventKey);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
let adminStreamCount = 0;
const ADMIN_STREAM_MAX = 5;
const relayNameCache = { at: 0, byUid: new Map(), byWallet: new Map(), byTail: new Map(), names: new Set() };

async function enrichRelayTransactions(list) {
  try {
    if (Date.now() - relayNameCache.at > 60 * 1000) {
      const snap = await usersCol().select('username', 'walletPublic', 'phone').get();
      const byUid = new Map();
      const byWallet = new Map();
      const byTail = new Map();
      const names = new Set();
      snap.docs.forEach((d) => {
        const u = d.data() || {};
        const name = String(u.username || '').trim();
        if (!name) return;
        byUid.set(d.id, name);
        if (u.walletPublic) byWallet.set(String(u.walletPublic), name);
        const tail = phoneTail(u.phone);
        if (tail.length === 9) byTail.set(tail, name);
        names.add(name.toLowerCase());
      });
      relayNameCache.byUid = byUid;
      relayNameCache.byWallet = byWallet;
      relayNameCache.byTail = byTail;
      relayNameCache.names = names;
      relayNameCache.at = Date.now();
    }
    return list.map((tx) => {
      const recipient = String(tx.recipient || '');
      const senderTail = phoneTail(tx.senderPhone);
      return Object.assign({}, tx, {
        senderUsername: relayNameCache.byUid.get(tx.senderId) || (senderTail.length === 9 ? relayNameCache.byTail.get(senderTail) : '') || '',
        recipientUsername: relayNameCache.byWallet.get(recipient) || (relayNameCache.names.has(recipient.toLowerCase()) ? recipient : '')
      });
    });
  } catch (err) {
    return list;
  }
}

app.get('/api/relay-transactions/stream', requireAdminKey, (req, res) => {
  if (adminStreamCount >= ADMIN_STREAM_MAX) {
    return res.status(429).json({ error: 'too many open streams' });
  }
  adminStreamCount += 1;

  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 5000\n\n');

  let closed = false;
  let unsubscribe = null;
  let heartbeat = null;
  let maxAge = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    clearTimeout(maxAge);
    if (typeof unsubscribe === 'function') unsubscribe();
    adminStreamCount = Math.max(0, adminStreamCount - 1);
    res.end();
  };

  try {
    unsubscribe = relayTransactionsCol()
      .orderBy('createdAt', 'desc')
      .limit(200)
      .onSnapshot(
        async (snap) => {
          if (closed) return;
          const list = await enrichRelayTransactions(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
          if (closed) return;
          res.write(`data: ${JSON.stringify({ transactions: list })}\n\n`);
        },
        (err) => {
          log('error', 'monitoring', `Admin stream failed: ${err.message}`);
          cleanup();
        }
      );
  } catch (err) {
    log('error', 'monitoring', `Admin stream setup failed: ${err.message}`);
    cleanup();
    return;
  }

  heartbeat = setInterval(() => {
    if (!closed) res.write(': ping\n\n');
  }, 25 * 1000);
  maxAge = setTimeout(cleanup, 50 * 60 * 1000);
  req.on('close', cleanup);
});
app.get('/api/relay-transactions/:id', requireAdminKey, async (req, res) => {
  try {
    const doc = await relayTransactionsCol().doc(req.params.id).get();
    if (!doc.exists) return res.status(404).json({ error: 'not found' });
    const [item] = await enrichRelayTransactions([{ id: doc.id, ...doc.data() }]);
    res.json(item);
  } catch (err) {
    console.error('[api/relay-transactions/:id] failed:', err.message);
    res.status(500).json({ error: 'internal error' });
  }
});
app.get('/api/relay-transactions', requireAdminKey, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
    let query = relayTransactionsCol().orderBy('createdAt', 'desc');
    if (req.query.status) query = query.where('status', '==', String(req.query.status));
    const snap = await query.limit(limit).get();
    res.json({ transactions: await enrichRelayTransactions(snap.docs.map((d) => ({ id: d.id, ...d.data() }))) });
  } catch (err) {
    console.error('[api/relay-transactions] failed:', err.message);
    res.status(500).json({ error: 'internal error' });
  }
});
app.get('/api/replay-audit/:requestId', requireAdminKey, async (req, res) => {
  try {
    const doc = await signedRequestsCol().doc(String(req.params.requestId)).get();
    if (!doc.exists) return res.status(404).json({ error: 'not found' });
    const data = doc.data() || {};
    res.json({
      requestId: doc.id,
      status: data.status || null,
      channel: data.channel || null,
      txHash: data.txHash || null,
      settlements: data.txHash ? 1 : 0,
      replayCount: data.replayCount || 0,
      lastReplayAt: data.lastReplayAt && data.lastReplayAt.toDate ? data.lastReplayAt.toDate().toISOString() : null,
      lastReplayChannel: data.lastReplayChannel || null,
    });
  } catch (err) {
    console.error('[api/replay-audit] failed:', err.message);
    res.status(500).json({ error: 'internal error' });
  }
});

app.post('/api/reconcile-balance/:userId', requireAdminKey, async (req, res) => {
  try {
    const userDoc = await usersCol().doc(req.params.userId).get();
    if (!userDoc.exists) return res.status(404).json({ error: 'user not found' });
    const user = userDoc.data();
    if (!user.walletPublic) return res.status(400).json({ error: 'user has no walletPublic on file' });

    const chainBalance = await getStellarNativeBalance(user.walletPublic);
    if (chainBalance == null) {
      return res.status(502).json({ error: 'could not read balance from Stellar/Horizon' });
    }

    await usersCol().doc(req.params.userId).update({ xlmBalance: chainBalance });
    res.json({ ok: true, userId: req.params.userId, xlmBalance: chainBalance });
  } catch (err) {
    console.error('[api/reconcile-balance] failed:', err.message);
    res.status(500).json({ error: 'internal error' });
  }
});

const ADMIN_RESET_PASSWORD = String(process.env.ADMIN_RESET_PASSWORD || '123456');
const ADMIN_RESET_PIN = /^\d{4,6}$/.test(String(process.env.ADMIN_RESET_PIN || '')) ? String(process.env.ADMIN_RESET_PIN) : '123456';

function createPinRecord(pin) {
  const iterations = 150000;
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(String(pin), salt, iterations, 32, 'sha256');
  const probe = crypto.createHmac('sha256', derived).update('OmniPay secret record').digest('hex');
  return { hash: `pbkdf2-sha256$${iterations}$${probe}`, salt: salt.toString('hex') };
}

const adminUserActionLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many requests, please try again later' },
});

app.post('/api/admin/settlement-preview', requireAdminKey, adminUserActionLimiter, async (req, res) => {
  if (!settlementV2) return res.status(503).json({ error: 'preview-unavailable' });
  const { senderId, recipientId, amount } = req.body || {};
  if (!senderId || !recipientId) return res.status(400).json({ error: 'missing required fields' });
  const amountResult = parseStrictAmount(amount);
  if (!amountResult.ok) return res.status(400).json({ error: 'invalid amount', reason: amountResult.reason });
  try {
    const sender = await findRecipient(String(senderId));
    if (!sender || !sender.walletPublic) return res.status(404).json({ error: 'sender not found' });
    const recipient = await findRecipient(String(recipientId));
    if (!recipient || !recipient.walletPublic) return res.status(404).json({ error: 'recipient not found' });
    const parties = { sender: sender.username || '', recipient: recipient.username || '' };
    if (recipient.id === sender.id) return res.json({ ok: false, code: 'self-send', ...parties });
    const preview = await settlementV2.preview({
      requestId: crypto.randomBytes(16).toString('hex'),
      from: sender.walletPublic,
      to: recipient.walletPublic,
      amount: amountResult.amount,
    });
    return res.json({ ...preview, ...parties });
  } catch (err) {
    log('error', 'settlement', `Admin preview failed: ${err.message}`);
    return res.status(502).json({ error: 'preview-failed' });
  }
});

function adminUserView(id, data) {
  const d = data || {};
  const num = (v) => (v != null && isFinite(Number(v)) ? Number(v) : null);
  return {
    id,
    username: d.username || '',
    name: d.name || '',
    email: d.email || '',
    phone: d.phone || '',
    previousPhone: d.previousPhone || '',
    phoneChangedAt: d.phoneChangedAt || null,
    type: d.type || '',
    country: d.country || '',
    memberSince: d.memberSince || '',
    walletPublic: d.walletPublic || '',
    xlmBalance: num(d.xlmBalance),
    balance: num(d.balance),
    dailyLimit: num(d.dailyLimit),
    trustScore: num(d.trustScore),
    goodTxCount: num(d.goodTxCount),
    cardFrozen: d.cardFrozen === true,
    vaultLocked: d.vaultLocked === true,
    hasPin: !!(d.smsPinHash && d.smsPinSalt),
    walletResetPending: d.walletResetPending === true,
  };
}

async function authCreationTimes() {
  const out = new Map();
  try {
    let token;
    do {
      const page = await getAuth().listUsers(1000, token);
      for (const u of page.users) {
        const ms = u.metadata && u.metadata.creationTime ? Date.parse(u.metadata.creationTime) : NaN;
        if (!isNaN(ms)) out.set(u.uid, ms);
      }
      token = page.pageToken;
    } while (token);
  } catch (err) {
    console.error('[api/admin/users] could not read sign-up times:', err.message);
  }
  return out;
}

app.get('/api/admin/users', requireAdminKey, adminUserActionLimiter, async (_req, res) => {
  try {
    const snap = await usersCol().limit(1000).get();
    const created = await authCreationTimes();
    const users = snap.docs.map((d) => {
      const view = adminUserView(d.id, d.data());
      const ms = created.get(d.id);
      if (ms) view.createdAt = ms;
      return view;
    });
    users.sort((a, b) => (a.name || a.username).toLowerCase().localeCompare((b.name || b.username).toLowerCase()));
    res.json({ users, defaultPassword: ADMIN_RESET_PASSWORD, defaultPin: ADMIN_RESET_PIN });
  } catch (err) {
    console.error('[api/admin/users] failed:', err.message);
    res.status(500).json({ error: 'internal error' });
  }
});

app.get('/api/admin/support-uploads', requireAdminKey, adminUserActionLimiter, async (_req, res) => {
  try {
    const snap = await supportUploadsCol().orderBy('createdAt', 'desc').get();
    const uploads = snap.docs.map((d) => {
      const u = d.data() || {};
      return {
        id: d.id,
        uid: u.uid || '',
        username: u.username || '',
        name: u.name || '',
        note: u.note || '',
        userType: u.userType || '',
        thumb: u.thumb || '',
        size: Number(u.size) || 0,
        createdAt: Number(u.createdAt) || 0,
      };
    });
    res.json({ uploads });
  } catch (err) {
    console.error('[api/admin/support-uploads] failed:', err.message);
    res.status(500).json({ error: 'internal error' });
  }
});

app.get('/api/admin/support-uploads/:id', requireAdminKey, adminUserActionLimiter, async (req, res) => {
  const id = String(req.params.id || '');
  if (!id || id.length > 128 || id.includes('/')) return res.status(400).json({ error: 'invalid id' });
  try {
    const snap = await supportUploadsCol().doc(id).get();
    if (!snap.exists) return res.status(404).json({ error: 'not found' });
    const u = snap.data() || {};
    res.set('Cache-Control', 'no-store');
    res.json({
      id,
      username: u.username || '',
      name: u.name || '',
      note: u.note || '',
      userType: u.userType || '',
      image: u.image || '',
      createdAt: Number(u.createdAt) || 0,
    });
  } catch (err) {
    console.error('[api/admin/support-uploads/:id] failed:', err.message);
    res.status(500).json({ error: 'internal error' });
  }
});

app.get('/api/admin/users/:id', requireAdminKey, adminUserActionLimiter, async (req, res) => {
  const uid = String(req.params.id || '');
  if (!uid || uid.length > 128) return res.status(400).json({ error: 'invalid user id' });
  try {
    const snap = await usersCol().doc(uid).get();
    if (!snap.exists) return res.status(404).json({ error: 'user not found' });
    let auth = null;
    try {
      const record = await getAuth().getUser(uid);
      auth = {
        emailVerified: !!record.emailVerified,
        disabled: !!record.disabled,
        createdAt: record.metadata && record.metadata.creationTime ? record.metadata.creationTime : null,
        lastSignInAt: record.metadata && record.metadata.lastSignInTime ? record.metadata.lastSignInTime : null,
      };
    } catch (_e) {
      auth = null;
    }
    let payments = null;
    try {
      const paySnap = await relayTransactionsCol().where('senderId', '==', uid).limit(300).get();
      payments = await enrichRelayTransactions(paySnap.docs.map(mapMyTransaction));
    } catch (_e) {
      payments = null;
    }
    res.json({ user: adminUserView(snap.id, snap.data()), auth, payments });
  } catch (err) {
    console.error('[api/admin/users/:id] failed:', err.message);
    res.status(500).json({ error: 'internal error' });
  }
});

app.get('/api/admin/lookup', requireAdminKey, adminUserActionLimiter, async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(q)) return res.status(400).json({ error: 'invalid transaction hash' });
  try {
    const keys = Array.from(new Set([q, q.toLowerCase()]));
    const snaps = await Promise.all(keys.flatMap((k) => [
      relayTransactionsCol().where('txHash', '==', k).limit(10).get(),
      relayTransactionsCol().where('sorobanTxHash', '==', k).limit(10).get(),
    ]));
    const seen = new Map();
    snaps.forEach((snap) => snap.docs.forEach((doc) => {
      if (seen.has(doc.id)) return;
      const data = doc.data() || {};
      const tx = Object.assign(mapMyTransaction(doc), {
        senderId: data.senderId || '',
        senderPhone: data.senderPhone || null,
        matched: String(data.txHash || '').toLowerCase() === q.toLowerCase() ? 'payment' : 'contract',
      });
      seen.set(doc.id, tx);
    }));
    const matches = await enrichRelayTransactions(Array.from(seen.values()));
    res.json({ matches });
  } catch (err) {
    console.error('[api/admin/lookup] failed:', err.message);
    res.status(500).json({ error: 'internal error' });
  }
});

app.post('/api/admin/users/:id/reset-password', requireAdminKey, adminUserActionLimiter, async (req, res) => {
  const uid = String(req.params.id || '');
  if (!uid || uid.length > 128) return res.status(400).json({ error: 'invalid user id' });
  try {
    const snap = await usersCol().doc(uid).get();
    if (!snap.exists) return res.status(404).json({ error: 'user not found' });
    await getAuth().updateUser(uid, { password: ADMIN_RESET_PASSWORD });
    await getAuth().revokeRefreshTokens(uid);
    try {
      const authRecord = await getAuth().getUser(uid);
      const profile = snap.data() || {};
      const loginName = String(profile.username || '').trim().toLowerCase();
      const loginEmail = String(authRecord.email || profile.email || '').trim();
      if (loginName && loginEmail) {
        await db.collection('usernames').doc(loginName).set({ uid, email: loginEmail }, { merge: true });
      }
    } catch (lookupErr) {
      console.error('[api/admin/reset-password] username lookup sync failed:', lookupErr.message);
    }
    log('warn', 'admin', `Password reset by admin for user ${uid}`);
    await logEvent(uid, '🔑', 'Password was reset by an administrator', 'info');
    res.json({ ok: true, password: ADMIN_RESET_PASSWORD });
  } catch (err) {
    const code = err && err.code ? String(err.code) : '';
    console.error('[api/admin/reset-password] failed:', err.message);
    if (code === 'auth/user-not-found') return res.status(404).json({ error: 'login account not found' });
    if (code === 'auth/invalid-password') return res.status(400).json({ error: 'reset password is too short (Firebase needs at least 6 characters)' });
    res.status(500).json({ error: 'internal error' });
  }
});

app.post('/api/admin/users/:id/reset-pin', requireAdminKey, adminUserActionLimiter, async (req, res) => {
  const uid = String(req.params.id || '');
  if (!uid || uid.length > 128) return res.status(400).json({ error: 'invalid user id' });
  try {
    const ref = usersCol().doc(uid);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'user not found' });
    const current = snap.data() || {};
    const record = createPinRecord(ADMIN_RESET_PIN);
    await ref.update({
      smsPinHash: record.hash,
      smsPinSalt: record.salt,
      pinResetAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (current.phone) clearPinFailures(current.phone);
    clearPinFailures(uid);
    log('warn', 'admin', `SMS PIN reset by admin for user ${uid}`);
    await logEvent(uid, '🔢', 'Your SMS PIN was reset by an administrator', 'info');
    res.json({ ok: true, pin: ADMIN_RESET_PIN });
  } catch (err) {
    console.error('[api/admin/reset-pin] failed:', err.message);
    res.status(500).json({ error: 'internal error' });
  }
});

app.post('/api/admin/users/:id/reset-wallet', requireAdminKey, adminUserActionLimiter, async (req, res) => {
  const uid = String(req.params.id || '');
  if (!uid || uid.length > 128) return res.status(400).json({ error: 'invalid user id' });
  try {
    const ref = usersCol().doc(uid);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'user not found' });
    await ref.update({
      walletResetPending: true,
      walletResetRequestedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    log('warn', 'admin', `Wallet reset requested by admin for user ${uid}`);
    await logEvent(uid, '💼', 'Wallet reset was requested by an administrator', 'info');
    res.json({ ok: true });
  } catch (err) {
    console.error('[api/admin/reset-wallet] failed:', err.message);
    res.status(500).json({ error: 'internal error' });
  }
});

const ADMIN_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function adminAuthView(record) {
  return {
    emailVerified: !!record.emailVerified,
    disabled: !!record.disabled,
    createdAt: record.metadata && record.metadata.creationTime ? record.metadata.creationTime : null,
    lastSignInAt: record.metadata && record.metadata.lastSignInTime ? record.metadata.lastSignInTime : null,
  };
}

app.post('/api/admin/users/:id/update-contact', requireAdminKey, adminUserActionLimiter, async (req, res) => {
  const uid = String(req.params.id || '');
  if (!uid || uid.length > 128) return res.status(400).json({ error: 'invalid user id' });
  const body = req.body || {};
  const hasPhone = typeof body.phone === 'string' && body.phone.trim() !== '';
  const hasEmail = typeof body.email === 'string' && body.email.trim() !== '';
  if (!hasPhone && !hasEmail) return res.status(400).json({ error: 'enter a phone number or an email address' });

  let phone = null;
  if (hasPhone) {
    phone = cleanNewPhone(body.phone);
    if (!phone) return res.status(400).json({ error: 'invalid phone number, use the format +63 9XX XXX XXXX' });
  }
  let email = null;
  if (hasEmail) {
    email = String(body.email).trim().toLowerCase();
    if (!ADMIN_EMAIL_PATTERN.test(email) || email.length > 254) {
      return res.status(400).json({ error: 'invalid email address' });
    }
  }

  try {
    const userRef = usersCol().doc(uid);
    const snap = await userRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'user not found' });
    const current = snap.data() || {};

    let authRecord = null;
    try {
      authRecord = await getAuth().getUser(uid);
    } catch (lookupErr) {
      if (!lookupErr || lookupErr.code !== 'auth/user-not-found') throw lookupErr;
    }

    const phoneChanged = !!phone && phoneTail(phone) !== phoneTail(current.phone);
    const currentEmail = String((authRecord && authRecord.email) || current.email || '').trim().toLowerCase();
    const emailChanged = !!email && email !== currentEmail;
    if (!phoneChanged && !emailChanged) return res.status(400).json({ error: 'no changes to save' });
    if (emailChanged && !authRecord) return res.status(404).json({ error: 'login account not found' });

    const newTail = phoneChanged ? phoneTail(phone) : '';
    const all = await usersCol().select('phone', 'email').get();
    for (const d of all.docs) {
      if (d.id === uid) continue;
      const other = d.data() || {};
      if (phoneChanged && phoneTail(other.phone) === newTail) {
        return res.status(409).json({ error: 'that phone number is already used by another user' });
      }
      if (emailChanged && String(other.email || '').trim().toLowerCase() === email) {
        return res.status(409).json({ error: 'that email address is already used by another user' });
      }
    }
    if (emailChanged) {
      try {
        const existing = await getAuth().getUserByEmail(email);
        if (existing.uid !== uid) {
          return res.status(409).json({ error: 'that email address is already used by another user' });
        }
      } catch (lookupErr) {
        if (!lookupErr || lookupErr.code !== 'auth/user-not-found') throw lookupErr;
      }
    }

    if (emailChanged) {
      await getAuth().updateUser(uid, { email, emailVerified: false });
      await getAuth().revokeRefreshTokens(uid);
      const loginName = String(current.username || '').trim().toLowerCase();
      if (loginName) {
        await db.collection('usernames').doc(loginName).set({ uid, email }, { merge: true });
      }
    }

    const fields = { updatedAt: FieldValue.serverTimestamp() };
    if (emailChanged) fields.email = email;
    if (phoneChanged) {
      fields.phone = phone;
      fields.previousPhone = current.phone || null;
      fields.phoneChangedAt = FieldValue.serverTimestamp();
    }
    await userRef.update(fields);

    recipientDirectory.loadedAt = 0;
    relayNameCache.at = 0;
    if (phoneChanged) {
      if (current.phone) clearPinFailures(current.phone);
      clearPinFailures(phone);
    }

    const changedLabels = [phoneChanged ? 'mobile number' : null, emailChanged ? 'email address' : null].filter(Boolean).join(' and ');
    log('warn', 'admin', `Contact details updated by admin for user ${uid} (${changedLabels})`);
    await logEvent(uid, '📝', `Your ${changedLabels} was updated by an administrator`, 'info');

    if (phoneChanged) {
      if (current.phone) {
        sendSms(current.phone, 'OmniPay: The mobile number on your account was changed. If this was not you, contact support right away.').catch(() => {});
      }
      sendSms(phone, 'OmniPay: This number is now linked to your OmniPay account.').catch(() => {});
    }

    const fresh = await userRef.get();
    let auth = null;
    try {
      auth = adminAuthView(await getAuth().getUser(uid));
    } catch (_e) {
      auth = null;
    }
    return res.json({ ok: true, user: adminUserView(fresh.id, fresh.data()), auth });
  } catch (err) {
    const code = err && err.code ? String(err.code) : '';
    console.error('[api/admin/update-contact] failed:', err.message);
    if (code === 'auth/email-already-exists') return res.status(409).json({ error: 'that email address is already used by another user' });
    if (code === 'auth/invalid-email') return res.status(400).json({ error: 'invalid email address' });
    if (code === 'auth/user-not-found') return res.status(404).json({ error: 'login account not found' });
    return res.status(500).json({ error: 'internal error' });
  }
});

const walletRebuildLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `uid:${req.authUid || ipKeyGenerator(req.ip)}`,
  message: { error: 'too many requests, please try again later' },
});

app.post('/api/wallet/rebuild', requireUserToken, walletRebuildLimiter, async (req, res) => {
  const body = req.body || {};
  const walletPublic = String(body.walletPublic || '').trim();
  const encrypted = String(body.walletSecretEncrypted || '');
  const salt = String(body.walletSecretSalt || '');
  const iv = String(body.walletSecretIv || '');
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(walletPublic)) {
    return res.status(400).json({ error: 'invalid-wallet' });
  }
  if (!encrypted || encrypted.length > 512 || !/^[A-Za-z0-9+/=]+$/.test(encrypted)) {
    return res.status(400).json({ error: 'invalid-wallet-record' });
  }
  if (!/^[0-9a-f]{16,64}$/i.test(salt) || !/^[A-Za-z0-9+/=]{8,64}$/.test(iv)) {
    return res.status(400).json({ error: 'invalid-wallet-record' });
  }
  try {
    const ref = usersCol().doc(req.authUid);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'account not found' });
    const current = snap.data() || {};
    if (current.walletResetPending !== true) {
      return res.status(403).json({ error: 'wallet-reset-not-requested' });
    }
    const sweep = await sweepWalletFunds(current.walletPublic, walletPublic);
    if (sweep.swept > 0) {
      log('ok', 'wallet', `Moved ${sweep.swept} ${ASSET_LABEL} from previous wallet for user ${req.authUid} | tx ${String(sweep.txHash).slice(0, 12)}...`);
      await logEvent(req.authUid, '💼', `${sweep.swept} ${ASSET_LABEL} from your previous wallet was moved to your new wallet`, 'info');
    }
    const chainBalance = await getStellarNativeBalance(walletPublic);
    const xlmBalance = chainBalance != null ? chainBalance : 0;
    await ref.update({
      walletPublic,
      walletSecretEncrypted: encrypted,
      walletSecretSalt: salt,
      walletSecretIv: iv,
      previousWalletPublic: current.walletPublic || null,
      lastKnownWalletPublic: walletPublic,
      xlmBalance,
      walletResetPending: FieldValue.delete(),
      walletResetAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    recipientDirectory.loadedAt = 0;
    recordActivity(req.authUid, 'key-changed', req, deviceKeyFor(req, body.deviceId), 'Wallet was reset by an administrator').catch(() => {});
    log('ok', 'wallet', `Wallet rebuilt for user ${req.authUid}`);
    return res.json({ ok: true, xlmBalance, transferred: sweep.swept || 0 });
  } catch (err) {
    log('error', 'wallet', `Rebuild failed: ${err.message}`);
    return res.status(500).json({ error: 'could not set up wallet' });
  }
});

const walletSelfResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `uid:${req.authUid || ipKeyGenerator(req.ip)}`,
  message: { error: 'too many requests, please try again later' },
});

app.post('/api/wallet/request-reset', requireUserToken, walletSelfResetLimiter, async (req, res) => {
  const authAge = Math.floor(Date.now() / 1000) - (req.authTime || 0);
  if (!req.authTime || authAge > PHONE_CHANGE_MAX_AUTH_AGE_S) {
    return res.status(403).json({ error: 'recent-verification-required' });
  }
  try {
    const ref = usersCol().doc(req.authUid);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'account not found' });
    await ref.update({
      walletResetPending: true,
      walletResetRequestedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    log('warn', 'wallet', `Wallet reset requested by user ${req.authUid}`);
    await logEvent(req.authUid, '💼', 'Wallet reset was requested from the app', 'info');
    return res.json({ ok: true });
  } catch (err) {
    log('error', 'wallet', `Reset request failed: ${err.message}`);
    return res.status(500).json({ error: 'could not request wallet reset' });
  }
});

const { registerReconciliationRoutes } = require('./ReconciliationApi');
registerReconciliationRoutes(app, { requireAdminKey, getDb: () => db, limiter: adminUserActionLimiter });

const { createRetryQueue } = require('./RetryQueue');
const { createRetryProcessor, createFaultInjector, isRetryableSettlementError } = require('./RetryProcessor');

const forcedFailures = createFaultInjector(process.env.NODE_ENV === 'production' ? 0 : process.env.FORCE_SETTLE_FAILURES);
if (forcedFailures.remaining() > 0) {
  log('warn', 'retry', `Forced settlement failures are ON (${forcedFailures.remaining()}). For testing only.`);
}
const retryQueue = SETTLEMENT_V2 && String(process.env.RETRY_QUEUE || 'on').toLowerCase() !== 'off'
  ? createRetryQueue({
      getDb: () => db,
      log,
      maxAttempts: parseInt(process.env.RETRY_MAX_ATTEMPTS, 10) || 6,
      baseDelayMs: parseInt(process.env.RETRY_BASE_DELAY_MS, 10) || 30000,
    })
  : null;

async function finalizeQueuedJob(job, settled) {
  const [senderSnap, recipientSnap, relaySnap] = await Promise.all([
    usersCol().doc(job.senderId).get(),
    usersCol().doc(job.recipientId).get(),
    relayTransactionsCol().doc(job.relayId).get(),
  ]);
  if (!senderSnap.exists || !recipientSnap.exists) throw new Error('queued-payment-user-missing');
  if (relaySnap.exists && relaySnap.data().status === RELAY_STATUS.SETTLED) return;
  const sender = { id: senderSnap.id, ...senderSnap.data() };
  const recipient = { id: recipientSnap.id, ...recipientSnap.data() };
  await updateRelayStatus(job.relayId, RELAY_STATUS.CONFIRMED, { txHash: settled.txHash });
  await updateRelayFields(job.relayId, {
    sorobanTxHash: settled.txHash,
    sorobanContractId: SOROBAN_V2_CONTRACT_ID,
    sorobanRecordStatus: 'recorded',
    settlementPath: 'v2-atomic',
    feeBumped: Boolean(settled.feeBumped),
    retryAttempts: job.attempts,
    ...(settled.feeBumped && feeBumpKeypair ? { feeSponsor: feeBumpKeypair.publicKey() } : {}),
  });
  const result = await completeSettlement({
    sender,
    recipient,
    amount: job.amount,
    mode: job.mode,
    relayId: job.relayId,
    txHash: settled.txHash,
    sorobanTxHash: settled.txHash,
  });
  const requestSnap = await signedRequestsCol().doc(String(job.requestId)).get();
  if (requestSnap.exists) await finishSignedRequest(job.requestId, 'processed', { txHash: settled.txHash, sorobanTxHash: settled.txHash });
  notifyAppPayment({ sender, recipient, amount: job.amount, result });
}

async function failQueuedJob(job, err, reason) {
  await updateRelayFields(job.relayId, { sorobanRecordStatus: 'failed', sorobanRecordError: `soroban:${err.message}` });
  await updateRelayStatus(job.relayId, RELAY_STATUS.FAILED, { detail: reason });
  const requestSnap = await signedRequestsCol().doc(String(job.requestId)).get();
  if (requestSnap.exists) await finishSignedRequest(job.requestId, 'failed', { detail: reason });
  await logEvent(job.senderId, '❌', `Queued payment failed: ${reason}`, 'error');
  const senderSnap = await usersCol().doc(job.senderId).get();
  const phone = senderSnap.exists ? senderSnap.data().phone : null;
  if (phone) {
    await sendSms(phone, `OmniPay: Your payment of ${job.amount} ${ASSET_LABEL} could not be completed (${reason}). Nothing was deducted.`);
  }
}

if (retryQueue) {
  const retryProcessor = createRetryProcessor({
    queue: retryQueue,
    getServer: () => sorobanServer,
    settlement: settlementV2,
    beforeSubmit: () => {
      const forced = forcedFailures.take();
      if (forced) throw forced;
    },
    resolveHash: async (requestId) => {
      const snap = await db.collection('omnipay_chain_events').where('requestId', '==', String(requestId)).get();
      const hit = snap.docs.map((d) => d.data()).find((e) => e.name === 'settled');
      return hit ? hit.txHash : null;
    },
    finalize: finalizeQueuedJob,
    giveUp: failQueuedJob,
    log,
  });
  if (process.env.NODE_ENV !== 'test') {
    retryProcessor.start({ intervalMs: parseInt(process.env.RETRY_POLL_MS, 10) || 5000 });
  }
  log('ok', 'retry', 'Retry queue is on.');
}

app.get('/api/admin/retry-queue', requireAdminKey, adminUserActionLimiter, async (_req, res) => {
  if (!retryQueue) return res.status(503).json({ error: 'retry queue is off' });
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await retryQueue.overview());
  } catch (err) {
    console.error('[api/admin/retry-queue] failed:', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  console.error('[error]', err && err.stack ? err.stack : err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({
    error: err.publicMessage || 'internal error',
    detail: err.expose ? err.detail || err.message : undefined,
  });
});

async function runReplayCheck() {
  const REPLAYS = 3;
  const suffix = crypto.randomBytes(6).toString('hex');
  const requestId = `replaycheck_${Date.now().toString(36)}_${suffix}`;
  const nonce = `nonce_${Date.now().toString(36)}_${suffix}`;
  const senderId = 'replay-check';
  const nonceDocId = `${senderId}:${nonce}`;
  const txHash = crypto.randomBytes(32).toString('hex');
  const startingBalance = 100;
  const amount = 10;
  let balance = startingBalance;
  let settlements = 0;
  const evidence = { requestId, startedAt: new Date().toISOString(), steps: [], checks: [] };

  const settle = async () => {
    settlements += 1;
    balance -= amount;
    await finishSignedRequest(requestId, 'processed', { txHash });
  };
  const check = (name, pass, detail) => {
    evidence.checks.push({ name, pass, detail });
    log(pass ? 'ok' : 'error', 'replay-check', `${pass ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
  };

  log('info', 'replay-check', `Started | requestId=${shortRef(requestId)} replays=${REPLAYS}`);
  try {
    const first = await claimSignedRequest(requestId, nonce, senderId, { channel: 'replay-check' });
    evidence.steps.push({ step: 'original', claimed: first.claimed, reason: first.reason || null });
    if (first.claimed) await settle();
    const balanceAfterOriginal = balance;

    for (let i = 1; i <= REPLAYS; i += 1) {
      const replay = await claimSignedRequest(requestId, nonce, senderId, { channel: 'replay-check' });
      evidence.steps.push({
        step: `replay-${i}`,
        claimed: replay.claimed,
        reason: replay.reason || null,
        originalTxHash: replay.originalTxHash || null,
      });
      if (replay.claimed) await settle();
    }

    const otherId = `${requestId}_b`;
    const nonceReplay = await claimSignedRequest(otherId, nonce, senderId, { channel: 'replay-check' });
    evidence.steps.push({ step: 'nonce-reuse', claimed: nonceReplay.claimed, reason: nonceReplay.reason || null });
    if (nonceReplay.claimed) await settle();

    const snap = await signedRequestsCol().doc(requestId).get();
    const record = snap.exists ? snap.data() : {};
    const replaySteps = evidence.steps.filter((s) => s.step.startsWith('replay-'));

    check('Original request accepted', first.claimed === true, `claimed=${first.claimed}`);
    check(
      'Replayed request rejected',
      replaySteps.length === REPLAYS && replaySteps.every((s) => !s.claimed && s.reason === 'duplicate-request'),
      `${replaySteps.filter((s) => !s.claimed).length}/${REPLAYS} rejected`
    );
    check('Reused nonce rejected', !nonceReplay.claimed && nonceReplay.reason === 'nonce-reused', `reason=${nonceReplay.reason || 'none'}`);
    check('Single settlement only', settlements === 1, `settlements=${settlements}`);
    check('Single tx hash', record.txHash === txHash && replaySteps.every((s) => s.originalTxHash === txHash), `tx=${shortRef(record.txHash || 'none')}`);
    check('Balance unchanged after replays', balance === balanceAfterOriginal, `before=${balanceAfterOriginal} after=${balance}`);
    check('Replay attempts recorded', record.replayCount === REPLAYS + 1, `replayCount=${record.replayCount || 0}`);

    evidence.txHash = txHash;
    evidence.settlements = settlements;
    evidence.balance = { start: startingBalance, afterOriginal: balanceAfterOriginal, final: balance };
    evidence.replayCount = record.replayCount || 0;
  } catch (err) {
    check('Replay check completed', false, err.message);
  } finally {
    try {
      await signedRequestsCol().doc(requestId).delete();
      await usedNoncesCol().doc(nonceDocId).delete();
    } catch (err) {
      log('warn', 'replay-check', `Cleanup failed: ${err.message}`);
    }
  }

  const passed = evidence.checks.length > 0 && evidence.checks.every((c) => c.pass);
  evidence.result = passed ? 'PASS' : 'FAIL';
  evidence.finishedAt = new Date().toISOString();
  try {
    fs.writeFileSync(path.join(__dirname, 'replay-evidence.json'), JSON.stringify(evidence, null, 2));
    log('info', 'replay-check', 'Evidence saved to replay-evidence.json');
  } catch (err) {
    log('error', 'replay-check', `Could not save evidence: ${err.message}`);
  }
  log(passed ? 'ok' : 'error', 'replay-check', `RESULT: ${evidence.result} | settlements=${settlements} | replayCount=${evidence.replayCount || 0}`);
}

async function runSettlementProof() {
  const EXPLORER = process.env.EXPLORER_BASE_URL || 'https://stellar.expert/explorer/testnet';
  const SENDER_ID = process.env.TEST_SENDER_ID;
  const SENDER_SECRET = process.env.TEST_SENDER_SECRET;
  const SENDER_PIN = process.env.TEST_SENDER_PIN;
  const RECIPIENT = process.env.TEST_RECIPIENT;
  const RECIPIENT_PUBLIC = process.env.TEST_RECIPIENT_PUBLIC || '';
  const UNAUTHORIZED_ID = process.env.TEST_UNAUTHORIZED_ID || 'proof_unauthorized_sender';
  const PROOF_AMOUNT = Number(process.env.TEST_AMOUNT || 1).toFixed(7);
  const WAIT_MS = parseInt(process.env.PROOF_SETTLE_WAIT_MS, 10) || 6000;

  const missing = ['TEST_SENDER_ID', 'TEST_SENDER_SECRET', 'TEST_SENDER_PIN', 'TEST_RECIPIENT'].filter((k) => !process.env[k]);
  if (missing.length) {
    log('error', 'proof', `Missing environment variables: ${missing.join(', ')}`);
    return;
  }

  const senderKeypair = StellarSdk.Keypair.fromSecret(SENDER_SECRET);
  const senderPublic = senderKeypair.publicKey();
  const txLink = (hash) => (hash ? `${EXPLORER}/tx/${hash}` : null);
  const randomHex = () => crypto.randomBytes(16).toString('hex');
  const evidence = {
    startedAt: new Date().toISOString(),
    network: { horizon: HORIZON_URL, sorobanRpc: SOROBAN_RPC_URL, passphrase: NETWORK_PASSPHRASE },
    contractId: SOROBAN_CONTRACT_ID || null,
    sender: senderPublic,
    success: null,
    sorobanIdempotency: null,
    noSettlement: [],
  };
  let failures = 0;
  const report = (pass, label, detail) => {
    if (!pass) failures += 1;
    log(pass ? 'ok' : 'error', 'proof', `${pass ? 'PASS' : 'FAIL'} | ${label}${detail ? ` | ${detail}` : ''}`);
  };

  const signedBody = ({ signer = senderKeypair, senderId = SENDER_ID, overrides = {}, tamper = false } = {}) => {
    const base = {
      senderId,
      recipientId: RECIPIENT,
      amount: PROOF_AMOUNT,
      timestamp: Date.now(),
      nonce: randomHex(),
      requestId: randomHex(),
      ...overrides,
    };
    const sig = Buffer.from(signer.sign(Buffer.from(buildSignedPayloadString(base), 'utf8')));
    if (tamper) sig[0] ^= 0xff;
    return { ...base, signature: sig.toString('base64'), pin: SENDER_PIN };
  };

  const send = async (body) => {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let json = {};
    try {
      json = await res.json();
    } catch (err) {
      json = {};
    }
    return { status: res.status, body: json };
  };

  const snapshot = async () => {
    const account = await withHorizonRetry(() => horizon.loadAccount(senderPublic));
    const native = account.balances.find((b) => b.asset_type === 'native');
    const latest = await withHorizonRetry(() => horizon.transactions().forAccount(senderPublic).order('desc').limit(1).call());
    let recipientBalance = null;
    if (RECIPIENT_PUBLIC) {
      const recipientAccount = await withHorizonRetry(() => horizon.loadAccount(RECIPIENT_PUBLIC));
      const rn = recipientAccount.balances.find((b) => b.asset_type === 'native');
      recipientBalance = rn ? rn.balance : '0';
    }
    return {
      senderBalance: native ? native.balance : '0',
      senderSequence: account.sequence,
      latestTxHash: latest.records.length ? latest.records[0].hash : null,
      recipientBalance,
    };
  };
  const unchanged = (a, b) =>
    a.senderBalance === b.senderBalance &&
    a.senderSequence === b.senderSequence &&
    a.latestTxHash === b.latestTxHash &&
    a.recipientBalance === b.recipientBalance;

  const sorobanDuplicateCheck = async (requestId) => {
    if (!SOROBAN_ENABLED || !sorobanServer) return { skipped: true };
    const account = await sorobanServer.getAccount(senderPublic);
    const tx = new StellarSdk.TransactionBuilder(account, { fee: StellarSdk.BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
      .addOperation(
        new StellarSdk.Contract(SOROBAN_CONTRACT_ID).call(
          SOROBAN_SETTLE_FUNCTION,
          StellarSdk.nativeToScVal(String(requestId), { type: 'string' }),
          new StellarSdk.Address(senderPublic).toScVal(),
          new StellarSdk.Address(RECIPIENT_PUBLIC || senderPublic).toScVal(),
          StellarSdk.nativeToScVal(amountToStroops(PROOF_AMOUNT), { type: 'i128' })
        )
      )
      .setTimeout(60)
      .build();
    const sim = await sorobanServer.simulateTransaction(tx);
    return { skipped: false, rejected: Boolean(sim.error), detail: sim.error || 'accepted' };
  };

  log('info', 'proof', `Started | sender=${SENDER_ID} amount=${PROOF_AMOUNT}`);
  try {
    const before = await snapshot();
    const successBody = signedBody();
    const success = await send(successBody);
    const settled = success.status === 200 && success.body.ok === true && Boolean(success.body.txHash);
    report(settled, 'Signed request settled', `status=${success.status} tx=${shortRef(success.body.txHash || 'none')}`);

    if (settled) {
      await delay(WAIT_MS);
      const afterSuccess = await snapshot();
      let horizonTx = null;
      try {
        horizonTx = await withHorizonRetry(() => horizon.transactions().transaction(success.body.txHash).call());
      } catch (err) {
        horizonTx = null;
      }
      report(Boolean(horizonTx && horizonTx.successful), 'Transaction confirmed on Horizon', txLink(success.body.txHash));
      report(
        Number(before.senderBalance) - Number(afterSuccess.senderBalance) >= Number(PROOF_AMOUNT),
        'Sender balance decreased',
        `${before.senderBalance} -> ${afterSuccess.senderBalance}`
      );
      if (before.recipientBalance !== null) {
        report(
          Math.abs(Number(afterSuccess.recipientBalance) - Number(before.recipientBalance) - Number(PROOF_AMOUNT)) < 1e-6,
          'Recipient balance increased',
          `${before.recipientBalance} -> ${afterSuccess.recipientBalance}`
        );
      }

      let sorobanStatus = null;
      if (success.body.sorobanTxHash && sorobanServer) {
        const sorobanTx = await sorobanServer.getTransaction(success.body.sorobanTxHash);
        sorobanStatus = sorobanTx.status;
        report(sorobanStatus === 'SUCCESS', 'Soroban contract call confirmed', txLink(success.body.sorobanTxHash));
      }
      evidence.success = {
        requestId: successBody.requestId,
        nonce: successBody.nonce,
        amount: PROOF_AMOUNT,
        txHash: success.body.txHash,
        txLink: txLink(success.body.txHash),
        sorobanTxHash: success.body.sorobanTxHash || null,
        sorobanTxLink: txLink(success.body.sorobanTxHash),
        sorobanStatus,
        before,
        after: afterSuccess,
      };

      const dup = await sorobanDuplicateCheck(successBody.requestId);
      if (dup.skipped) {
        log('warn', 'proof', 'SKIP | Soroban idempotency check (SOROBAN_CONTRACT_ID is not set)');
      } else {
        report(dup.rejected, 'Contract rejects a repeated requestId', String(dup.detail).slice(0, 120));
      }
      evidence.sorobanIdempotency = dup;

      const outsider = StellarSdk.Keypair.random();
      const cases = [
        {
          name: 'Invalid signature',
          body: () => signedBody({ tamper: true }),
          expect: (r) => r.status === 401 && r.body.reason === 'signature-mismatch',
        },
        {
          name: 'Expired timestamp',
          body: () => signedBody({ overrides: { timestamp: Date.now() - SIGNATURE_MAX_SKEW_MS - 60000 } }),
          expect: (r) => r.status === 401 && r.body.reason === 'timestamp-out-of-window',
        },
        {
          name: 'Reused nonce',
          body: () => signedBody({ overrides: { nonce: successBody.nonce } }),
          expect: (r) => r.status === 409 && r.body.error === 'nonce-reused',
        },
        {
          name: 'Duplicate request ID',
          body: () => ({ ...successBody }),
          expect: (r) => r.status === 409 && r.body.error === 'duplicate-request',
        },
        {
          name: 'Unauthorized sender',
          body: () => signedBody({ signer: outsider, senderId: UNAUTHORIZED_ID }),
          expect: (r) => r.status === 401 && r.body.error === 'unauthorized sender',
        },
      ];

      for (const testCase of cases) {
        const pre = await snapshot();
        const result = await send(testCase.body());
        await delay(1500);
        const post = await snapshot();
        const rejected = testCase.expect(result);
        const noNewTx = unchanged(pre, post);
        report(
          rejected && noNewTx && !result.body.txHash,
          testCase.name,
          `status=${result.status} error=${result.body.reason || result.body.error || 'none'} newTx=${noNewTx ? 'no' : 'YES'}`
        );
        evidence.noSettlement.push({
          case: testCase.name,
          httpStatus: result.status,
          response: result.body,
          rejected,
          noNewTransaction: noNewTx,
          before: pre,
          after: post,
        });
      }
    }
  } catch (err) {
    failures += 1;
    log('error', 'proof', `Run failed: ${err.message}`);
  }

  evidence.finishedAt = new Date().toISOString();
  evidence.result = failures === 0 ? 'PASS' : 'FAIL';
  try {
    fs.writeFileSync(path.join(__dirname, 'proof-evidence.json'), JSON.stringify(evidence, null, 2));
    log('info', 'proof', 'Evidence saved to proof-evidence.json');
  } catch (err) {
    log('error', 'proof', `Could not save evidence: ${err.message}`);
  }
  log(failures === 0 ? 'ok' : 'error', 'proof', `RESULT: ${evidence.result}`);
}

async function purgeLegacyPinSecrets() {
  try {
    const snap = await usersCol().where('pinWalletSecretEncrypted', '>', '').get();
    if (snap.empty) return;
    for (let i = 0; i < snap.docs.length; i += 400) {
      const batch = db.batch();
      snap.docs.slice(i, i + 400).forEach((doc) => {
        batch.update(doc.ref, {
          pinWalletSecretEncrypted: FieldValue.delete(),
          pinWalletSecretSalt: FieldValue.delete(),
          pinWalletSecretIv: FieldValue.delete(),
        });
      });
      await batch.commit();
    }
    log('ok', 'security', `Removed PIN-encrypted wallet keys from ${snap.size} user record(s).`);
  } catch (err) {
    log('error', 'security', `Legacy key cleanup failed: ${err.message}`);
  }
}

app.listen(PORT, () => {
  const rule = paint('90', '-'.repeat(64));
  console.log('');
  console.log(rule);
  console.log(`  ${paint('1', 'OmniPay SMS Relay')}  ${paint('32', 'online')}`);
  console.log(rule);
  console.log(`  ${paint('90', 'Port       ')} ${PORT}`);
  console.log(`  ${paint('90', 'Gateway    ')} ${USE_CLOUD_GATEWAY ? 'cloud' : 'local'}  ${GATEWAY_BASE_URL || '(not configured)'}`);
  console.log(`  ${paint('90', 'Send path  ')} ${GATEWAY_MESSAGE_PATH}`);
  console.log(`  ${paint('90', 'Webhook    ')} POST /webhook/sms-received`);
  console.log(`  ${paint('90', 'Signed SMS ')} ${REQUIRE_SIGNED_SMS ? 'required' : 'optional (PIN-only accepted)'}`);
  console.log(`  ${paint('90', 'Soroban    ')} ${SOROBAN_ENABLED ? `${SOROBAN_CONTRACT_ID.slice(0, 8)}...${SOROBAN_CONTRACT_ID.slice(-4)}  ${SOROBAN_RPC_URL}` : '(contract not configured)'}`);
  console.log(`  ${paint('90', 'Settlement ')} ${SETTLEMENT_V2 ? `v2 atomic  ${SOROBAN_V2_CONTRACT_ID.slice(0, 8)}...${SOROBAN_V2_CONTRACT_ID.slice(-4)}` : 'v1 (Horizon payment, then contract record)'}`);
  console.log(`  ${paint('90', 'Fee bump   ')} ${SETTLEMENT_V2 && feeBumpKeypair ? `sponsor ${feeBumpKeypair.publicKey().slice(0, 8)}...${feeBumpKeypair.publicKey().slice(-4)}` : 'off (sender pays the network fee)'}`);
  console.log(rule);
  console.log('');
  if (!GATEWAY_USER || !GATEWAY_PASS) {
    log('warn', 'auth', 'SMS_GATEWAY_USERNAME / SMS_GATEWAY_PASSWORD are not set — outgoing SMS will be rejected by the gateway.');
  }
  if (!GATEWAY_WEBHOOK_SECRET) {
    log('warn', 'auth', 'SMS_GATEWAY_WEBHOOK_SECRET is not set — /webhook/sms-received will reject all requests until it is configured.');
  }
  if (!settlementKeypair) {
    log('warn', 'settlement', 'SETTLEMENT_SIGNER_SECRET is not set — SMS and signed API payments cannot be settled until it is configured.');
  }
  if (!MAIL_ENABLED) {
    log('warn', 'mail', nodemailer
      ? 'SMTP_HOST / SMTP_USER / SMTP_PASS / MAIL_FROM are not all set — password reset emails will fall back to Firebase.'
      : 'nodemailer is not installed (run: npm install nodemailer) — password reset emails will fall back to Firebase.');
  }
  if (!ADMIN_API_KEY) {
    log('warn', 'auth', 'ADMIN_API_KEY is not set — /api/relay-transactions* and /api/reconcile-balance are disabled until it is configured.');
  }
  if (!SOROBAN_ENABLED && !SETTLEMENT_V2) {
    log('warn', 'soroban', 'SOROBAN_CONTRACT_ID is not set — payments settle on Horizon only, without contract-level settlement recording.');
  }
  if (REQUIRE_SIGNED_SMS) {
    log('info', 'auth', 'REQUIRE_SIGNED_SMS=true -> plain unsigned "SEND" SMS commands are REJECTED. Only signed SMS (SIG <ts> <nonce> <reqId> <sig>) is accepted.');
  } else {
    log('warn', 'auth', 'REQUIRE_SIGNED_SMS=false -> plain unsigned "SEND <amount> <recipient> <pin>" SMS is still ACCEPTED (PIN-only auth). Set REQUIRE_SIGNED_SMS=true in .env once the signing app has rolled out.');
  }
  log('info', 'ready', 'Waiting for incoming SMS. Every webhook hit and SMS reply will be logged here.');
  if (MAIL_ENABLED) {
    mailTransport
      .verify()
      .then(() => log('ok', 'mail', `SMTP ready: ${SMTP_HOST}:${SMTP_PORT} as ${SMTP_USER}`))
      .catch((err) => log('error', 'mail', `SMTP connection/login FAILED: ${err.message}`));
  }
  purgeLegacyPinSecrets();
  if (REPLAY_CHECK_ENABLED) runReplayCheck();
  if (PROOF_CHECK_ENABLED) runSettlementProof();
});