const { createSignedPayments } = require('./SignedPayments');

const SENDER = { id: 'u1', walletPublic: 'GSENDER' };
const RECIPIENT = { id: 'u2', walletPublic: 'GRECIPIENT' };

function makeDeps(executeSend) {
  return {
    StellarSdk: { Asset: { native: () => ({ contractId: () => 'CTOKEN' }) } },
    settlement: { getRegisteredKey: jest.fn(async () => 'GSENDER') },
    verifySignatureV2: jest.fn(() => ({ ok: true })),
    networkPassphrase: 'Test SDF Network ; September 2015',
    contractId: 'CCONTRACT',
    getUser: jest.fn(async () => SENDER),
    findRecipient: jest.fn(async () => RECIPIENT),
    parseStrictAmount: jest.fn((a) => ({ ok: true, amount: Number(a) })),
    createRelayRecord: jest.fn(async () => 'relay1'),
    updateRelayStatus: jest.fn(async () => {}),
    validationFailedStatus: 'validation_failed',
    executeSend,
    isSignerEnabled: jest.fn(async () => true),
    log: jest.fn(),
  };
}

function makeRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

const req = {
  authUid: 'u1',
  body: {
    recipientId: 'u2',
    amount: 5,
    requestId: 'req_0123456789abcdef',
    nonce: 1,
    expiresAt: 1999999999,
    signature: 'sig',
  },
};

describe('sendSigned and the retry queue', () => {
  test('a queued payment answers 202 queued, not an error', async () => {
    const deps = makeDeps(jest.fn(async () => ({ ok: false, queued: true, code: 'queued', detail: 'rpc-timeout', relayId: 'relay1' })));
    const res = makeRes();
    await createSignedPayments(deps).sendSigned(req, res);
    expect(res.statusCode).toBe(202);
    expect(res.body).toEqual({ ok: false, error: 'queued', queued: true, status: 'queued', detail: 'rpc-timeout', relayId: 'relay1' });
  });

  test('the signed fields reach executeSend', async () => {
    const executeSend = jest.fn(async () => ({ ok: false, queued: true, code: 'queued', detail: 'x', relayId: 'relay1' }));
    await createSignedPayments(makeDeps(executeSend)).sendSigned(req, makeRes());
    expect(executeSend.mock.calls[0][0].signed).toEqual({ nonce: 1, expiresAt: 1999999999, signature: 'sig' });
  });

  test('a contract rejection still answers 422', async () => {
    const deps = makeDeps(jest.fn(async () => ({ ok: false, code: 'nonce-used', detail: 'nonce-used', relayId: 'relay1' })));
    const res = makeRes();
    await createSignedPayments(deps).sendSigned(req, res);
    expect(res.statusCode).toBe(422);
    expect(res.body.error).toBe('nonce-used');
  });

  test('a settled payment answers 200 with the hash', async () => {
    const deps = makeDeps(jest.fn(async () => ({ ok: true, txHash: 'abc', sorobanTxHash: 'abc', newSenderBal: 95 })));
    const res = makeRes();
    await createSignedPayments(deps).sendSigned(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, txHash: 'abc', newSenderBalance: 95, relayId: 'relay1' });
  });
});
