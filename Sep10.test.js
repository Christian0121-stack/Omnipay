const crypto = require('crypto');
const StellarSdk = require('stellar-sdk');
const { createSep10 } = require('./Sep10');

const PASSPHRASE = StellarSdk.Networks.TESTNET;
const serverKey = StellarSdk.Keypair.random();
const client = StellarSdk.Keypair.random();
const other = StellarSdk.Keypair.random();
const JWT_SECRET = crypto.randomBytes(32).toString('hex');

function make(overrides = {}) {
  return createSep10({
    StellarSdk,
    signingSecret: serverKey.secret(),
    jwtSecret: JWT_SECRET,
    homeDomain: 'omnipay.example',
    networkPassphrase: PASSPHRASE,
    ...overrides,
  });
}

function signChallenge(xdr, keypairs) {
  const tx = StellarSdk.TransactionBuilder.fromXDR(xdr, PASSPHRASE);
  keypairs.forEach((kp) => tx.sign(kp));
  return tx.toXDR();
}

function res() {
  const r = { statusCode: 200 };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

describe('challenge', () => {
  test('is a transaction signed by the server with sequence number 0', () => {
    const sep = make();
    const { transaction, network_passphrase } = sep.createChallenge(client.publicKey());
    expect(network_passphrase).toBe(PASSPHRASE);
    const tx = StellarSdk.TransactionBuilder.fromXDR(transaction, PASSPHRASE);
    expect(tx.sequence).toBe('0');
    expect(tx.source).toBe(serverKey.publicKey());
    expect(tx.signatures).toHaveLength(1);
    expect(tx.operations[0].type).toBe('manageData');
    expect(tx.operations[0].source).toBe(client.publicKey());
    expect(tx.operations[0].name).toBe('omnipay.example auth');
  });

  test('is different every time', () => {
    const sep = make();
    const a = sep.createChallenge(client.publicKey()).transaction;
    const b = sep.createChallenge(client.publicKey()).transaction;
    expect(a).not.toBe(b);
  });

  test.each([[''], ['nope'], [undefined], ['S' + 'A'.repeat(55)]])('rejects the account %p', (account) => {
    expect(() => make().createChallenge(account)).toThrow(expect.objectContaining({ code: 'invalid-account' }));
  });

  test('is unavailable without the signing and session secrets', () => {
    const sep = make({ signingSecret: '', jwtSecret: '' });
    expect(sep.enabled).toBe(false);
    expect(() => sep.createChallenge(client.publicKey())).toThrow(expect.objectContaining({ code: 'sep10-disabled' }));
  });

  test('stays disabled instead of throwing when the signing secret is invalid', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let sep;
    expect(() => { sep = make({ signingSecret: 'not-a-secret' }); }).not.toThrow();
    expect(sep.enabled).toBe(false);
    expect(sep.signingKey).toBeNull();
    expect(warn).toHaveBeenCalled();
    expect(() => sep.createChallenge(client.publicKey())).toThrow(expect.objectContaining({ code: 'sep10-disabled' }));
    warn.mockRestore();
  });
});

describe('response', () => {
  test('issues a session for a challenge signed by the account', () => {
    const sep = make();
    const { transaction } = sep.createChallenge(client.publicKey());
    const { token, claims } = sep.redeemChallenge(signChallenge(transaction, [client]));
    expect(claims.sub).toBe(client.publicKey());
    expect(claims.iss).toBe('https://omnipay.example/auth');
    expect(claims.exp - claims.iat).toBe(3600);
    expect(sep.verifySession(token)).toMatchObject({ sub: client.publicKey() });
  });

  test('refuses a challenge nobody signed', () => {
    const sep = make();
    const { transaction } = sep.createChallenge(client.publicKey());
    expect(() => sep.redeemChallenge(transaction)).toThrow(expect.objectContaining({ code: 'invalid-signature' }));
  });

  test('refuses a challenge signed by a different key', () => {
    const sep = make();
    const { transaction } = sep.createChallenge(client.publicKey());
    expect(() => sep.redeemChallenge(signChallenge(transaction, [other]))).toThrow(
      expect.objectContaining({ code: 'invalid-signature' })
    );
  });

  test('refuses a challenge that this server did not create', () => {
    const sep = make();
    const forged = make({ signingSecret: StellarSdk.Keypair.random().secret() });
    const { transaction } = forged.createChallenge(client.publicKey());
    expect(() => sep.redeemChallenge(signChallenge(transaction, [client]))).toThrow(
      expect.objectContaining({ code: 'invalid-challenge' })
    );
  });

  test('refuses a challenge for another home domain', () => {
    const sep = make();
    const foreign = make({ homeDomain: 'evil.example' });
    const { transaction } = foreign.createChallenge(client.publicKey());
    expect(() => sep.redeemChallenge(signChallenge(transaction, [client]))).toThrow(
      expect.objectContaining({ code: 'invalid-challenge' })
    );
  });

  test('refuses a challenge for another network', () => {
    const sep = make();
    const publicNetwork = make({ networkPassphrase: StellarSdk.Networks.PUBLIC });
    const { transaction } = publicNetwork.createChallenge(client.publicKey());
    const tx = StellarSdk.TransactionBuilder.fromXDR(transaction, StellarSdk.Networks.PUBLIC);
    tx.sign(client);
    expect(() => sep.redeemChallenge(tx.toXDR())).toThrow(expect.objectContaining({ code: 'invalid-challenge' }));
  });

  test('refuses a challenge that was already redeemed', () => {
    const sep = make();
    const { transaction } = sep.createChallenge(client.publicKey());
    const signed = signChallenge(transaction, [client]);
    sep.redeemChallenge(signed);
    expect(() => sep.redeemChallenge(signed)).toThrow(expect.objectContaining({ code: 'challenge-already-used' }));
  });

  test.each([[''], [undefined], [null], ['not xdr'], [42]])('refuses the transaction %p', (value) => {
    expect(() => make().redeemChallenge(value)).toThrow(expect.objectContaining({ code: expect.stringMatching(/invalid-challenge/) }));
  });

  describe('expiry', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('refuses a challenge after it has expired', () => {
      const sep = make({ challengeTtlSeconds: 60 });
      const { transaction } = sep.createChallenge(client.publicKey());
      const signed = signChallenge(transaction, [client]);
      jest.setSystemTime(Date.now() + 20 * 60 * 1000);
      expect(() => sep.redeemChallenge(signed)).toThrow(expect.objectContaining({ code: 'challenge-expired' }));
    });
  });
});

describe('session', () => {
  function session(sep = make()) {
    const { transaction } = sep.createChallenge(client.publicKey());
    return sep.redeemChallenge(signChallenge(transaction, [client])).token;
  }

  test('is rejected when the token is changed', () => {
    const sep = make();
    const [h, , m] = session(sep).split('.');
    const forgedBody = Buffer.from(JSON.stringify({ sub: other.publicKey(), iss: 'https://omnipay.example/auth', exp: 9999999999 })).toString('base64url');
    expect(() => sep.verifySession(`${h}.${forgedBody}.${m}`)).toThrow(expect.objectContaining({ code: 'invalid-session' }));
  });

  test('is rejected when signed with another secret', () => {
    const token = session(make({ jwtSecret: 'x'.repeat(64) }));
    expect(() => make().verifySession(token)).toThrow(expect.objectContaining({ code: 'invalid-session' }));
  });

  test('is rejected with the none algorithm', () => {
    const sep = make();
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({ sub: client.publicKey(), iss: 'https://omnipay.example/auth', exp: 9999999999 })).toString('base64url');
    expect(() => sep.verifySession(`${header}.${body}.`)).toThrow(expect.objectContaining({ code: 'invalid-session' }));
  });

  test.each([[''], ['a.b'], ['a.b.c.d'], [undefined], ['....']])('is rejected for %p', (value) => {
    expect(() => make().verifySession(value)).toThrow(expect.objectContaining({ code: 'invalid-session' }));
  });

  test('expires', () => {
    let clock = 1800000000000;
    const sep = make({ now: () => clock, sessionTtlSeconds: 60 });
    const { transaction } = sep.createChallenge(client.publicKey());
    const { token } = sep.redeemChallenge(signChallenge(transaction, [client]));
    expect(sep.verifySession(token).sub).toBe(client.publicKey());
    clock += 61 * 1000;
    expect(() => sep.verifySession(token)).toThrow(expect.objectContaining({ code: 'session-expired' }));
  });
});

describe('requireWalletSession', () => {
  test('lets a valid session through and exposes its claims', () => {
    const sep = make();
    const { transaction } = sep.createChallenge(client.publicKey());
    const { token } = sep.redeemChallenge(signChallenge(transaction, [client]));
    const req = { headers: { 'x-wallet-session': `Bearer ${token}` } };
    const next = jest.fn();
    sep.requireWalletSession(req, res(), next);
    expect(next).toHaveBeenCalled();
    expect(req.walletSession.sub).toBe(client.publicKey());
  });

  test('rejects a missing session', () => {
    const r = res();
    const next = jest.fn();
    make().requireWalletSession({ headers: {} }, r, next);
    expect(r.statusCode).toBe(401);
    expect(r.body.error).toBe('wallet-session-required');
    expect(next).not.toHaveBeenCalled();
  });

  test('rejects an invalid session', () => {
    const r = res();
    const next = jest.fn();
    make().requireWalletSession({ headers: { 'x-wallet-session': 'junk' } }, r, next);
    expect(r.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('is unavailable when SEP-10 is not configured', () => {
    const r = res();
    make({ signingSecret: '', jwtSecret: '' }).requireWalletSession({ headers: {} }, r, jest.fn());
    expect(r.statusCode).toBe(503);
  });
});

describe('requireWalletSessionWhen', () => {
  function sessionFor(sep, kp) {
    const { transaction } = sep.createChallenge(kp.publicKey());
    return sep.redeemChallenge(signChallenge(transaction, [kp])).token;
  }

  test('requires a session when SEP-10 is on and the route requires it', () => {
    const r = res();
    const next = jest.fn();
    make().requireWalletSessionWhen(true)({ headers: {} }, r, next);
    expect(r.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('lets a valid session through and exposes its claims', () => {
    const sep = make();
    const req = { headers: { 'x-wallet-session': sessionFor(sep, client) } };
    const next = jest.fn();
    sep.requireWalletSessionWhen(true)(req, res(), next);
    expect(next).toHaveBeenCalled();
    expect(req.walletSession.sub).toBe(client.publicKey());
  });

  test('passes through when the route does not require a session', () => {
    const next = jest.fn();
    make().requireWalletSessionWhen(false)({ headers: {} }, res(), next);
    expect(next).toHaveBeenCalled();
  });

  test('passes through when SEP-10 is not configured, so payments keep working', () => {
    const next = jest.fn();
    make({ signingSecret: '', jwtSecret: '' }).requireWalletSessionWhen(true)({ headers: {} }, res(), next);
    expect(next).toHaveBeenCalled();
  });

  test('still rejects a bad session', () => {
    const r = res();
    const next = jest.fn();
    make().requireWalletSessionWhen(true)({ headers: { 'x-wallet-session': 'junk' } }, r, next);
    expect(r.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('sessionMatches', () => {
  test('is true when the session belongs to the account', () => {
    expect(make().sessionMatches({ walletSession: { sub: client.publicKey() } }, client.publicKey())).toBe(true);
  });

  test('is false when the session belongs to another account', () => {
    expect(make().sessionMatches({ walletSession: { sub: client.publicKey() } }, other.publicKey())).toBe(false);
  });

  test('is false when the account is missing', () => {
    expect(make().sessionMatches({ walletSession: { sub: client.publicKey() } }, undefined)).toBe(false);
  });

  test('is true when no session was required', () => {
    expect(make().sessionMatches({}, other.publicKey())).toBe(true);
  });
});
