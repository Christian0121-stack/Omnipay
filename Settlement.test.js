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
    ['HostError: Error(Contract, #1)', 'invalid-amount'],
    ['HostError: Error(Contract, #3)', 'self-send'],
    ['HostError: Error(Contract, #6)', 'not-admin'],
    ['HostError: Error(Contract, #7)', 'not-initialized'],
    ['HostError: Error(Contract, #8)', 'already-initialized'],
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

  test('matches the amounts settled on Testnet', () => {
    expect(amountToStroops(6)).toBe(60000000n);
    expect(amountToStroops(77)).toBe(770000000n);
    expect(amountToStroops(69)).toBe(690000000n);
  });

  test('handles zero', () => {
    expect(amountToStroops(0)).toBe(0n);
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

describe('fee-bump sponsorship', () => {
  const sponsor = StellarSdk.Keypair.random();

  test('wraps the signed settle transaction in a fee bump paid by the sponsor', async () => {
    const server = makeServer();
    const result = await makeSettlement(server, { getFeeBumpSigner: () => sponsor }).settleAtomicDetailed(call);
    expect(result).toEqual({ hash: HASH, feeBumped: true, feeStroops: '100' });

    const submitted = server.sendTransaction.mock.calls[0][0];
    expect(submitted).toBeInstanceOf(StellarSdk.FeeBumpTransaction);
    expect(submitted.feeSource).toBe(sponsor.publicKey());
    expect(submitted.innerTransaction.source).toBe(from);
    expect(submitted.signatures).toHaveLength(1);
    expect(submitted.innerTransaction.signatures).toHaveLength(1);
  });

  test('settleAtomic still returns only the hash', async () => {
    const server = makeServer();
    const hash = await makeSettlement(server, { getFeeBumpSigner: () => sponsor }).settleAtomic(call);
    expect(hash).toBe(HASH);
  });

  test('submits the plain transaction when no sponsor is configured', async () => {
    const server = makeServer();
    const result = await makeSettlement(server, { getFeeBumpSigner: () => null }).settleAtomicDetailed(call);
    expect(result.feeBumped).toBe(false);
    expect(server.sendTransaction.mock.calls[0][0]).toBeInstanceOf(StellarSdk.Transaction);
  });

  test('falls back to the sender paying the fee when the sponsor submission is rejected', async () => {
    const sendTransaction = jest
      .fn()
      .mockResolvedValueOnce({ status: 'ERROR' })
      .mockResolvedValueOnce({ status: 'PENDING', hash: HASH });
    const server = makeServer({ sendTransaction });
    const result = await makeSettlement(server, { getFeeBumpSigner: () => sponsor }).settleAtomicDetailed(call);
    expect(result).toEqual({ hash: HASH, feeBumped: false, feeStroops: '100' });
    expect(sendTransaction.mock.calls[0][0]).toBeInstanceOf(StellarSdk.FeeBumpTransaction);
    expect(sendTransaction.mock.calls[1][0]).toBeInstanceOf(StellarSdk.Transaction);
  });

  test('fails when both the sponsored and the plain submission are rejected', async () => {
    const server = makeServer({ sendTransaction: jest.fn(async () => ({ status: 'ERROR' })) });
    await expect(
      makeSettlement(server, { getFeeBumpSigner: () => sponsor }).settleAtomicDetailed(call)
    ).rejects.toMatchObject({ code: 'submit-error' });
    expect(server.sendTransaction).toHaveBeenCalledTimes(2);
  });
});

describe('preview', () => {
  test('simulates the settle call without submitting it and reports the estimated fee', async () => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ minResourceFee: '316195' })) });
    const result = await makeSettlement(server).preview(call);
    expect(result).toEqual({
      ok: true,
      code: null,
      estimatedFeeStroops: '316295',
      estimatedFeeXlm: '0.0316295',
      sponsored: false,
      resources: null,
      feeCapStroops: null,
      exceedsFeeCap: false,
    });
    expect(server.simulateTransaction).toHaveBeenCalledTimes(1);
    expect(server.sendTransaction).not.toHaveBeenCalled();
  });

  test('marks the payment as sponsored when a fee sponsor is configured', async () => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ minResourceFee: '0' })) });
    const result = await makeSettlement(server, { getFeeBumpSigner: () => StellarSdk.Keypair.random() }).preview(call);
    expect(result.sponsored).toBe(true);
    expect(result.estimatedFeeXlm).toBe('0.0000100');
  });

  test('maps a contract rejection to its error code', async () => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ error: 'HostError: Error(Contract, #2)' })) });
    const result = await makeSettlement(server).preview(call);
    expect(result).toMatchObject({ ok: false, code: 'already-settled' });
  });

  test('reports an unknown simulation failure', async () => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ error: 'trapped' })) });
    const result = await makeSettlement(server).preview(call);
    expect(result).toMatchObject({ ok: false, code: 'simulation-failed', detail: 'trapped' });
  });
});

describe('preview resources', () => {
  function simulationWithResources(resources, extra = {}) {
    return {
      minResourceFee: '316195',
      transactionData: { build: () => ({ resources: () => resources }) },
      ...extra,
    };
  }

  test('reports CPU instructions and ledger read and write bytes from the simulation', async () => {
    const resources = {
      instructions: () => 1234567,
      diskReadBytes: () => 900,
      writeBytes: () => 320,
    };
    const server = makeServer({ simulateTransaction: jest.fn(async () => simulationWithResources(resources)) });
    const result = await makeSettlement(server).preview(call);
    expect(result.resources).toEqual({ cpuInstructions: 1234567, readBytes: 900, writeBytes: 320 });
  });

  test('reads the plain-object resources returned by current SDK versions', async () => {
    const holder = { build: () => ({ resources: { instructions: 1234567, diskReadBytes: 900, writeBytes: 320 } }) };
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ minResourceFee: '1', transactionData: holder })) });
    const result = await makeSettlement(server).preview(call);
    expect(result.resources).toEqual({ cpuInstructions: 1234567, readBytes: 900, writeBytes: 320 });
  });

  test('reads resources from a real SorobanDataBuilder', async () => {
    const builder = new StellarSdk.SorobanDataBuilder();
    builder.setResources(2500000, 640, 128);
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ minResourceFee: '1', transactionData: builder })) });
    const result = await makeSettlement(server).preview(call);
    expect(result.resources).toEqual({ cpuInstructions: 2500000, readBytes: 640, writeBytes: 128 });
  });

  test('accepts the older readBytes accessor', async () => {
    const resources = { instructions: () => 10, readBytes: () => 20, writeBytes: () => 30 };
    const server = makeServer({ simulateTransaction: jest.fn(async () => simulationWithResources(resources)) });
    const result = await makeSettlement(server).preview(call);
    expect(result.resources).toEqual({ cpuInstructions: 10, readBytes: 20, writeBytes: 30 });
  });

  test('adds memory bytes when the simulation reports a cost', async () => {
    const resources = { instructions: () => 10, diskReadBytes: () => 20, writeBytes: () => 30 };
    const server = makeServer({
      simulateTransaction: jest.fn(async () => simulationWithResources(resources, { cost: { cpuInsns: '10', memBytes: '4096' } })),
    });
    const result = await makeSettlement(server).preview(call);
    expect(result.resources.memoryBytes).toBe(4096);
  });

  test('returns null resources when the simulation carries no transaction data', async () => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ minResourceFee: '1' })) });
    const result = await makeSettlement(server).preview(call);
    expect(result.ok).toBe(true);
    expect(result.resources).toBeNull();
  });

  test('returns null resources instead of failing when the data cannot be read', async () => {
    const server = makeServer({
      simulateTransaction: jest.fn(async () => ({
        minResourceFee: '1',
        transactionData: {
          build: () => {
            throw new Error('bad xdr');
          },
        },
      })),
    });
    const result = await makeSettlement(server).preview(call);
    expect(result.ok).toBe(true);
    expect(result.resources).toBeNull();
  });
});

function withFee(tx, fee) {
  return new Proxy(tx, {
    get: (target, key) => {
      if (key === 'fee') return fee;
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

describe('resource-based fee cap', () => {
  test('preview flags an estimate above the cap', async () => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ minResourceFee: '500000' })) });
    const result = await makeSettlement(server, { feeCapStroops: '400000' }).preview(call);
    expect(result).toMatchObject({ ok: true, feeCapStroops: '400000', exceedsFeeCap: true });
  });

  test('preview accepts an estimate at or below the cap', async () => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ minResourceFee: '399900' })) });
    const result = await makeSettlement(server, { feeCapStroops: 400000 }).preview(call);
    expect(result).toMatchObject({ feeCapStroops: '400000', exceedsFeeCap: false });
  });

  test('settlement is refused before signing or submitting when the estimate is above the cap', async () => {
    const prepareTransaction = jest.fn(async (tx) => withFee(tx, '900000'));
    const server = makeServer({ prepareTransaction });
    await expect(makeSettlement(server, { feeCapStroops: '400000' }).settleAtomic(call)).rejects.toMatchObject({
      code: 'fee-cap-exceeded',
    });
    expect(server.sendTransaction).not.toHaveBeenCalled();
  });

  test('settlement proceeds when the estimate is within the cap', async () => {
    const server = makeServer();
    const result = await makeSettlement(server, { feeCapStroops: '400000' }).settleAtomicDetailed(call);
    expect(result.hash).toBe(HASH);
  });

  test('no cap is applied when none is configured', async () => {
    const prepareTransaction = jest.fn(async (tx) => withFee(tx, '99999999'));
    const server = makeServer({ prepareTransaction });
    await expect(makeSettlement(server).settleAtomic(call)).resolves.toBe(HASH);
  });
});

describe('estimated fee on settlement', () => {
  test('returns the fee of the prepared transaction', async () => {
    const prepareTransaction = jest.fn(async (tx) => withFee(tx, '316295'));
    const server = makeServer({ prepareTransaction });
    const result = await makeSettlement(server).settleAtomicDetailed(call);
    expect(result.feeStroops).toBe('316295');
  });
});

describe('preview contract rejections', () => {
  test.each([
    ['Error(Contract, #4)', 'contract-paused'],
    ['Error(Contract, #5)', 'over-cap'],
    ['Error(Contract, #3)', 'self-send'],
    ['Error(Contract, #1)', 'invalid-amount'],
    ['Error(Contract, #7)', 'not-initialized'],
  ])('maps %s to %s without submitting', async (message, code) => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ error: `HostError: ${message}` })) });
    const result = await makeSettlement(server).preview(call);
    expect(result).toMatchObject({ ok: false, code, sponsored: false });
    expect(server.sendTransaction).not.toHaveBeenCalled();
  });

  test('truncates a long simulation error', async () => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ error: 'x'.repeat(500) })) });
    const result = await makeSettlement(server).preview(call);
    expect(result.detail).toHaveLength(200);
  });

  test('builds the preview from the sender, recipient and amount it was given', async () => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ minResourceFee: '1' })) });
    await makeSettlement(server).preview({ requestId: 'req-preview-0123456789', from, to, amount: 12.5 });
    expect(server.getAccount).toHaveBeenCalledWith(from);
    const simulated = server.simulateTransaction.mock.calls[0][0];
    const args = simulated.operations[0].func.invokeContract.args;
    expect(StellarSdk.scValToNative(args[1])).toBe(from);
    expect(StellarSdk.scValToNative(args[2])).toBe(to);
    expect(StellarSdk.scValToNative(args[4])).toBe(125000000n);
  });
});
