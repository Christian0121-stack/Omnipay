const StellarSdk = require('stellar-sdk');
const { createSettlement, contractErrorCode, amountToStroops } = require('./Settlement');

const PASSPHRASE = StellarSdk.Networks.TESTNET;
const CONTRACT = 'CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM';
const signer = StellarSdk.Keypair.random();
const from = StellarSdk.Keypair.random().publicKey();
const to = StellarSdk.Keypair.random().publicKey();
const HASH = 'a'.repeat(64);

function makeServer(overrides = {}) {
  return {
    getAccount: jest.fn(async (id) => new StellarSdk.Account(id, '100')),
    prepareTransaction: jest.fn(async (tx) => tx),
    sendTransaction: jest.fn(async () => ({ status: 'PENDING', hash: HASH })),
    getTransaction: jest.fn(async () => ({ status: 'SUCCESS' })),
    ...overrides,
  };
}

function makeSettlement(server, extra = {}) {
  return createSettlement({
    StellarSdk,
    getServer: () => server,
    contractId: CONTRACT,
    networkPassphrase: PASSPHRASE,
    getSigner: () => signer,
    delay: async () => {},
    pollAttempts: 3,
    ...extra,
  });
}

const call = { requestId: 'req-0123456789abcdef', from, to, amount: 1.5 };

describe('contractErrorCode', () => {
  test.each([
    ['HostError: Error(Contract, #2)', 'already-settled'],
    ['HostError: Error(Contract, #4)', 'contract-paused'],
    ['HostError: Error(Contract, #5)', 'over-cap'],
    ['HostError: Error(Contract, #3)', 'self-send'],
    ['HostError: Error(Contract, #99)', 'contract-error-99'],
  ])('%s', (message, expected) => {
    expect(contractErrorCode(message)).toBe(expected);
  });

  test('returns null for other errors', () => {
    expect(contractErrorCode('network down')).toBeNull();
    expect(contractErrorCode(undefined)).toBeNull();
  });
});

describe('amountToStroops', () => {
  test('converts XLM to stroops', () => {
    expect(amountToStroops(1)).toBe(10000000n);
    expect(amountToStroops(1.5)).toBe(15000000n);
    expect(amountToStroops('0.0000001')).toBe(1n);
  });
});

describe('settleAtomic', () => {
  test('builds one settle call with request id, from, to, token and amount', async () => {
    const server = makeServer();
    const hash = await makeSettlement(server).settleAtomic(call);
    expect(hash).toBe(HASH);

    const submitted = server.sendTransaction.mock.calls[0][0];
    expect(submitted.operations).toHaveLength(1);
    const invoke = submitted.operations[0].func.invokeContract;
    expect(String(invoke.functionName)).toBe('settle');
    const args = invoke.args;
    expect(args).toHaveLength(5);
    expect(StellarSdk.scValToNative(args[0])).toBe(call.requestId);
    expect(StellarSdk.scValToNative(args[1])).toBe(from);
    expect(StellarSdk.scValToNative(args[2])).toBe(to);
    expect(StellarSdk.scValToNative(args[3])).toBe(StellarSdk.Asset.native().contractId(PASSPHRASE));
    expect(StellarSdk.scValToNative(args[4])).toBe(15000000n);
  });

  test('loads the sender account and signs with the settlement signer', async () => {
    const server = makeServer();
    await makeSettlement(server).settleAtomic(call);
    expect(server.getAccount).toHaveBeenCalledWith(from);
    const submitted = server.sendTransaction.mock.calls[0][0];
    expect(submitted.signatures).toHaveLength(1);
  });

  test.each([
    ['Error(Contract, #2)', 'already-settled'],
    ['Error(Contract, #4)', 'contract-paused'],
    ['Error(Contract, #5)', 'over-cap'],
  ])('maps a simulation failure %s to %s without submitting', async (message, code) => {
    const server = makeServer({
      prepareTransaction: jest.fn(async () => {
        throw new Error(`HostError: ${message}`);
      }),
    });
    await expect(makeSettlement(server).settleAtomic(call)).rejects.toMatchObject({ code });
    expect(server.sendTransaction).not.toHaveBeenCalled();
  });

  test('rethrows a simulation failure that is not a contract error', async () => {
    const server = makeServer({
      prepareTransaction: jest.fn(async () => {
        throw new Error('rpc unavailable');
      }),
    });
    await expect(makeSettlement(server).settleAtomic(call)).rejects.toThrow('rpc unavailable');
  });

  test('retries TRY_AGAIN_LATER and then succeeds', async () => {
    const sendTransaction = jest
      .fn()
      .mockResolvedValueOnce({ status: 'TRY_AGAIN_LATER' })
      .mockResolvedValueOnce({ status: 'PENDING', hash: HASH });
    const server = makeServer({ sendTransaction });
    await expect(makeSettlement(server).settleAtomic(call)).resolves.toBe(HASH);
    expect(sendTransaction).toHaveBeenCalledTimes(2);
  });

  test('gives up when TRY_AGAIN_LATER repeats', async () => {
    const sendTransaction = jest.fn(async () => ({ status: 'TRY_AGAIN_LATER' }));
    const server = makeServer({ sendTransaction });
    await expect(makeSettlement(server, { sendAttempts: 2 }).settleAtomic(call)).rejects.toMatchObject({
      code: 'submit-try-again-later',
    });
    expect(sendTransaction).toHaveBeenCalledTimes(2);
  });

  test('fails when the submission is rejected', async () => {
    const server = makeServer({ sendTransaction: jest.fn(async () => ({ status: 'ERROR' })) });
    await expect(makeSettlement(server).settleAtomic(call)).rejects.toMatchObject({ code: 'submit-error' });
    expect(server.getTransaction).not.toHaveBeenCalled();
  });

  test('fails when the transaction is confirmed as failed', async () => {
    const server = makeServer({ getTransaction: jest.fn(async () => ({ status: 'FAILED' })) });
    await expect(makeSettlement(server).settleAtomic(call)).rejects.toMatchObject({
      code: 'transaction-failed',
      txHash: HASH,
    });
  });

  test('reports a confirmation timeout together with the transaction hash', async () => {
    const server = makeServer({ getTransaction: jest.fn(async () => ({ status: 'NOT_FOUND' })) });
    await expect(makeSettlement(server).settleAtomic(call)).rejects.toMatchObject({
      code: 'confirmation-timeout',
      txHash: HASH,
    });
    expect(server.getTransaction).toHaveBeenCalledTimes(3);
  });

  test('polls until the transaction is confirmed', async () => {
    const getTransaction = jest
      .fn()
      .mockResolvedValueOnce({ status: 'NOT_FOUND' })
      .mockResolvedValueOnce({ status: 'SUCCESS' });
    const server = makeServer({ getTransaction });
    await expect(makeSettlement(server).settleAtomic(call)).resolves.toBe(HASH);
    expect(getTransaction).toHaveBeenCalledTimes(2);
  });
});
