const crypto = require('crypto');

const b64url = (input) => Buffer.from(input).toString('base64url');

function createSep10({
  StellarSdk,
  signingSecret,
  jwtSecret,
  homeDomain,
  webAuthDomain,
  networkPassphrase,
  challengeTtlSeconds = 300,
  sessionTtlSeconds = 3600,
  now = () => Date.now(),
}) {
  let enabled = Boolean(signingSecret && jwtSecret && homeDomain);
  let serverKeypair = null;
  if (enabled) {
    try {
      serverKeypair = StellarSdk.Keypair.fromSecret(signingSecret);
    } catch (err) {
      enabled = false;
      console.warn('[sep10] SEP10_SIGNING_SECRET is not a valid Stellar secret key; SEP-10 is disabled');
    }
  }
  const authDomain = webAuthDomain || homeDomain;
  const issuer = `https://${authDomain}/auth`;
  const usedChallenges = new Map();

  function fail(code, message) {
    const err = new Error(message || code);
    err.code = code;
    return err;
  }

  function sweepUsed() {
    const cutoff = now();
    for (const [hash, expires] of usedChallenges) {
      if (expires <= cutoff) usedChallenges.delete(hash);
    }
  }

  function createChallenge(account) {
    if (!enabled) throw fail('sep10-disabled');
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(String(account || ''))) {
      throw fail('invalid-account', 'account must be a Stellar account address');
    }
    const transaction = StellarSdk.WebAuth.buildChallengeTx(
      serverKeypair,
      account,
      homeDomain,
      challengeTtlSeconds,
      networkPassphrase,
      authDomain
    );
    return { transaction, network_passphrase: networkPassphrase };
  }

  function sign(claims) {
    const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = b64url(JSON.stringify(claims));
    const mac = crypto.createHmac('sha256', jwtSecret).update(`${header}.${body}`).digest('base64url');
    return `${header}.${body}.${mac}`;
  }

  function redeemChallenge(transactionXdr) {
    if (!enabled) throw fail('sep10-disabled');
    if (typeof transactionXdr !== 'string' || !transactionXdr) throw fail('invalid-challenge', 'transaction is required');

    let read;
    try {
      read = StellarSdk.WebAuth.readChallengeTx(
        transactionXdr,
        serverKeypair.publicKey(),
        networkPassphrase,
        homeDomain,
        authDomain
      );
    } catch (err) {
      throw fail(/expired|timebounds/i.test(err.message) ? 'challenge-expired' : 'invalid-challenge', err.message);
    }
    const account = read.clientAccountID;

    let signers;
    try {
      signers = StellarSdk.WebAuth.verifyChallengeTxSigners(
        transactionXdr,
        serverKeypair.publicKey(),
        networkPassphrase,
        [account],
        homeDomain,
        authDomain
      );
    } catch (err) {
      const expired = /timebounds|expired/i.test(err.message);
      throw fail(expired ? 'challenge-expired' : 'invalid-signature', err.message);
    }
    if (!signers.includes(account)) throw fail('invalid-signature', 'challenge is not signed by the account');

    sweepUsed();
    const hash = Buffer.from(read.tx.hash()).toString('hex');
    if (usedChallenges.has(hash)) throw fail('challenge-already-used', 'challenge was already redeemed');
    usedChallenges.set(hash, now() + (challengeTtlSeconds + 60) * 1000);

    const issuedAt = Math.floor(now() / 1000);
    const claims = {
      iss: issuer,
      sub: account,
      iat: issuedAt,
      exp: issuedAt + sessionTtlSeconds,
      jti: crypto.randomBytes(16).toString('hex'),
      home_domain: homeDomain,
    };
    return { token: sign(claims), claims };
  }

  function verifySession(token) {
    if (!enabled) throw fail('sep10-disabled');
    const parts = String(token || '').split('.');
    if (parts.length !== 3) throw fail('invalid-session');
    const [header, body, mac] = parts;
    let parsedHeader;
    try {
      parsedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    } catch (err) {
      throw fail('invalid-session');
    }
    if (!parsedHeader || parsedHeader.alg !== 'HS256') throw fail('invalid-session');
    const expected = crypto.createHmac('sha256', jwtSecret).update(`${header}.${body}`).digest();
    const actual = Buffer.from(mac, 'base64url');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) throw fail('invalid-session');
    let claims;
    try {
      claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch (err) {
      throw fail('invalid-session');
    }
    if (!claims || claims.iss !== issuer) throw fail('invalid-session');
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(String(claims.sub || ''))) throw fail('invalid-session');
    if (!Number.isFinite(claims.exp) || claims.exp * 1000 <= now()) throw fail('session-expired');
    return claims;
  }

  function requireWalletSession(req, res, next) {
    if (!enabled) return res.status(503).json({ error: 'sep10-disabled' });
    const header = req.headers['x-wallet-session'] || '';
    const token = String(header).replace(/^Bearer\s+/i, '').trim();
    if (!token) return res.status(401).json({ error: 'wallet-session-required' });
    try {
      req.walletSession = verifySession(token);
      return next();
    } catch (err) {
      return res.status(401).json({ error: err.code || 'invalid-session' });
    }
  }

  function requireWalletSessionWhen(required) {
    return (req, res, next) => {
      if (!enabled || !required) return next();
      return requireWalletSession(req, res, next);
    };
  }

  function sessionMatches(req, account) {
    if (!req.walletSession) return true;
    return req.walletSession.sub === String(account || '');
  }

  return {
    enabled,
    signingKey: serverKeypair ? serverKeypair.publicKey() : null,
    homeDomain,
    createChallenge,
    redeemChallenge,
    verifySession,
    requireWalletSession,
    requireWalletSessionWhen,
    sessionMatches,
  };
}

module.exports = { createSep10 };
