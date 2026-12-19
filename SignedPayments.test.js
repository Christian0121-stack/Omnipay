const StellarSdk = require('stellar-sdk');
const { createSignedPayments } = require('./SignedPayments');
const { buildSignedPayloadV2, verifySignatureV2 } = require('./Signature');

const PASSPHRASE = StellarSdk.Networks.TESTNET;
const CONTRACT = 'CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM';
const TOKEN = StellarSdk.Asset.native().contractId(PASSPHRASE);
const NOW = 1800000000000;
const senderKey = StellarSdk.Keypair.random();
const recipientKey = StellarSdk.Keypair.random();
const sender = { id: 'u1', walletPublic: senderKey.publicKey() };
const recipient = { id: 'u2', walletPublic: recipientKey.publicKey() };
const REQUEST_ID = 'req-0123456789abcdef';

function res() {
  const r = { statusCode: 200 };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

function sign(overrides = {}) {
  const fields = {
    networkPassphrase: PASSPHRASE,
    contractId: CONTRACT,
    requestId: REQUEST_ID,
    from: sender.walletPublic,
    to: recipient.walletPublic,
    token: TOKEN,
    amount: '1.5000000',
    nonce: '7',
    expiresAt: String(NOW / 1000 + 300),
    ...overrides,
  };
  return { fields, signature: Buffer.from(senderKey.sign(buildSignedPayloadV2(fields))).toString('base64') };
}

function setup(extra = {}) {
  const settlement = {
    getRegisteredKey: jest.fn(async () => sender.walletPublic),
    registerKeyDetailed: jest.fn(async () => ({ hash: 'c'.repeat(64) })),
  };
  const deps = {
    StellarSdk,
    settlement,
    verifySignatureV2,
    networkPassphrase: PASSPHRASE,
    contractId: CONTRACT,
    getUser: jest.fn(async (uid) => (uid === 'u1' ? sender : null)),
    findRecipient: jest.fn(async () => recipient),
    parseStrictAmount: (v) => ({ ok: true, amount: Number(v) }),
    createRelayRecord: jest.fn(async () => 'relay-1'),
    updateRelayStatus: jest.fn(async () => {}),
    validationFailedStatus: 'validation_failed',
    executeSend: jest.fn(async () => ({ ok: true, txHash: 'd'.repeat(64), sorobanTxHash: 'd'.repeat(64), newSenderBal: 10 })),
    isSignerEnabled: jest.fn(async () => true),
    log: jest.fn(),
    now: () => NOW,
    ...extra,
  };
  return { deps, handlers: createSignedPayments(deps) };
}

function body(overrides = {}) {
  const { signature } = sign(overrides.sign);
  return { recipientId: 'u2', amount: '1.5000000', requestId: REQUEST_ID, nonce: '7', expiresAt: String(NOW / 1000 + 300), signature, ...overrides.body };
}

describe('sendSigned', () => {
  test('settles a correctly signed request and passes the signature on', async () => {
    const { deps, handlers } = setup();
    const r = res();
    await handlers.sendSigned({ authUid: 'u1', body: body() }, r);
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ ok: true, txHash: 'd'.repeat(64) });
    const call = deps.executeSend.mock.calls[0][0];
    expect(call.requestId).toBe(REQUEST_ID);
    expect(call.signed).toMatchObject({ nonce: '7' });
    expect(call.signed.signature).toBeTruthy();
  });

  test('rejects a signature made over a different amount', async () => {
    const { deps, handlers } = setup();
    const r = res();
    await handlers.sendSigned({ authUid: 'u1', body: body({ sign: { amount: '9.0000000' } }) }, r);
    expect(r.statusCode).toBe(401);
    expect(r.body).toMatchObject({ error: 'invalid signature', reason: 'signature-mismatch' });
    expect(deps.executeSend).not.toHaveBeenCalled();
  });

  test('rejects a signature made by a different key', async () => {
    const other = StellarSdk.Keypair.random();
    const { deps, handlers } = setup();
    const fields = sign().fields;
    const b = body();
    b.signature = Buffer.from(other.sign(buildSignedPayloadV2(fields))).toString('base64');
    const r = res();
    await handlers.sendSigned({ authUid: 'u1', body: b }, r);
    expect(r.statusCode).toBe(401);
    expect(deps.executeSend).not.toHaveBeenCalled();
  });

  test('rejects an expired signature', async () => {
    const { deps, handlers } = setup();
    const r = res();
    await handlers.sendSigned({ authUid: 'u1', body: body({ sign: { expiresAt: String(NOW / 1000 - 10) }, body: { expiresAt: String(NOW / 1000 - 10) } }) }, r);
    expect(r.statusCode).toBe(401);
    expect(r.body.reason).toBe('expired');
    expect(deps.executeSend).not.toHaveBeenCalled();
  });

  test('rejects when the key is not registered on-chain', async () => {
    const { deps, handlers } = setup();
    deps.settlement.getRegisteredKey.mockResolvedValue(null);
    const r = res();
    await handlers.sendSigned({ authUid: 'u1', body: body() }, r);
    expect(r.statusCode).toBe(409);
    expect(r.body.error).toBe('key-not-registered');
    expect(deps.executeSend).not.toHaveBeenCalled();
  });

  test('rejects an unknown session user', async () => {
    const { handlers } = setup();
    const r = res();
    await handlers.sendSigned({ authUid: 'nobody', body: body() }, r);
    expect(r.statusCode).toBe(401);
  });

  test('rejects missing fields and a bad request id', async () => {
    const { handlers } = setup();
    let r = res();
    await handlers.sendSigned({ authUid: 'u1', body: { recipientId: 'u2' } }, r);
    expect(r.statusCode).toBe(400);
    r = res();
    await handlers.sendSigned({ authUid: 'u1', body: body({ body: { requestId: 'short' } }) }, r);
    expect(r.statusCode).toBe(400);
    expect(r.body.error).toBe('invalid-requestid');
  });

  test('rejects an unknown recipient and a self-send', async () => {
    const { deps, handlers } = setup();
    deps.findRecipient.mockResolvedValueOnce(null);
    let r = res();
    await handlers.sendSigned({ authUid: 'u1', body: body() }, r);
    expect(r.statusCode).toBe(404);
    deps.findRecipient.mockResolvedValueOnce(sender);
    r = res();
    await handlers.sendSigned({ authUid: 'u1', body: body() }, r);
    expect(r.statusCode).toBe(422);
    expect(deps.executeSend).not.toHaveBeenCalled();
  });

  test('returns the settlement error code when sending fails', async () => {
    const { deps, handlers } = setup();
    deps.executeSend.mockResolvedValue({ ok: false, code: 'nonce-used', relayId: 'relay-1' });
    const r = res();
    await handlers.sendSigned({ authUid: 'u1', body: body() }, r);
    expect(r.statusCode).toBe(422);
    expect(r.body.error).toBe('nonce-used');
  });

  test('is unavailable without a settlement service', async () => {
    const { handlers } = setup({ settlement: null });
    const r = res();
    await handlers.sendSigned({ authUid: 'u1', body: body() }, r);
    expect(r.statusCode).toBe(503);
  });
});

describe('registerKey', () => {
  test('registers the wallet key when none is on-chain', async () => {
    const { deps, handlers } = setup();
    deps.settlement.getRegisteredKey.mockResolvedValue(null);
    const r = res();
    await handlers.registerKey({ authUid: 'u1' }, r);
    expect(r.body).toMatchObject({ ok: true, alreadyRegistered: false, txHash: 'c'.repeat(64) });
    expect(deps.settlement.registerKeyDetailed).toHaveBeenCalledWith({ account: sender.walletPublic, publicKey: sender.walletPublic });
  });

  test('is idempotent when the key is already registered', async () => {
    const { deps, handlers } = setup();
    const r = res();
    await handlers.registerKey({ authUid: 'u1' }, r);
    expect(r.body).toMatchObject({ ok: true, alreadyRegistered: true });
    expect(deps.settlement.registerKeyDetailed).not.toHaveBeenCalled();
  });

  test('refuses to overwrite a different registered key', async () => {
    const { deps, handlers } = setup();
    deps.settlement.getRegisteredKey.mockResolvedValue(recipient.walletPublic);
    const r = res();
    await handlers.registerKey({ authUid: 'u1' }, r);
    expect(r.statusCode).toBe(409);
    expect(deps.settlement.registerKeyDetailed).not.toHaveBeenCalled();
  });

  test('requires the settlement signer to be enabled on the account', async () => {
    const { deps, handlers } = setup();
    deps.settlement.getRegisteredKey.mockResolvedValue(null);
    deps.isSignerEnabled.mockResolvedValue(false);
    const r = res();
    await handlers.registerKey({ authUid: 'u1' }, r);
    expect(r.statusCode).toBe(422);
    expect(r.body.error).toBe('signer-not-enabled');
  });

  test('reports contract errors by code', async () => {
    const { deps, handlers } = setup();
    deps.settlement.getRegisteredKey.mockResolvedValue(null);
    deps.settlement.registerKeyDetailed.mockRejectedValue(Object.assign(new Error('x'), { code: 'contract-paused' }));
    const r = res();
    await handlers.registerKey({ authUid: 'u1' }, r);
    expect(r.statusCode).toBe(422);
    expect(r.body.error).toBe('contract-paused');
  });
});

describe('wallet session binding', () => {
  const session = (sub) => ({ sub });

  test('accepts a session for the sender wallet', async () => {
    const { deps, handlers } = setup({ walletSessionRequired: true });
    const r = res();
    await handlers.sendSigned({ authUid: 'u1', walletSession: session(sender.walletPublic), body: body() }, r);
    expect(r.statusCode).toBe(200);
    expect(deps.executeSend).toHaveBeenCalled();
  });

  test('rejects a session for a different wallet', async () => {
    const { deps, handlers } = setup({ walletSessionRequired: true });
    const r = res();
    await handlers.sendSigned({ authUid: 'u1', walletSession: session(recipient.walletPublic), body: body() }, r);
    expect(r.statusCode).toBe(401);
    expect(r.body.error).toBe('wallet-session-mismatch');
    expect(deps.executeSend).not.toHaveBeenCalled();
  });

  test('rejects a request without a session', async () => {
    const { deps, handlers } = setup({ walletSessionRequired: true });
    const r = res();
    await handlers.sendSigned({ authUid: 'u1', body: body() }, r);
    expect(r.statusCode).toBe(401);
    expect(deps.executeSend).not.toHaveBeenCalled();
  });

  test('also guards key registration', async () => {
    const { deps, handlers } = setup({ walletSessionRequired: true });
    deps.settlement.getRegisteredKey.mockResolvedValue(null);
    const r = res();
    await handlers.registerKey({ authUid: 'u1', walletSession: session(recipient.walletPublic) }, r);
    expect(r.statusCode).toBe(401);
    expect(deps.settlement.registerKeyDetailed).not.toHaveBeenCalled();
  });
});
