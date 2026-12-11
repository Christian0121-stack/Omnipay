const StellarSdk = require('stellar-sdk');
const { createSettlement, contractErrorCode } = require('./Settlement');

const PASSPHRASE = StellarSdk.Networks.TESTNET;
const CONTRACT = 'CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM';
const signer = StellarSdk.Keypair.random();
const sponsor = StellarSdk.Keypair.random();
const from = StellarSdk.Keypair.random().publicKey();
const to = StellarSdk.Keypair.random().publicKey();
const HASH = 'b'.repeat(64);
const SIGNATURE = Buffer.alloc(64, 7);

function makeServer(overrides = {}) {
  return {
    getAccount: jest.fn(async (id) => new StellarSdk.Account(id, '100')),
    prepareTransaction: jest.fn(async (tx) => tx),
    sendTransaction: jest.fn(async () => ({ status: 'PENDING', hash: HASH })),
    getTransaction: jest.fn(async () => ({ status: 'SUCCESS' })),
    simulateTransaction: jest.fn(),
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

function invocation(tx) {
  const invoke = tx.operations[0].func.invokeContract;
  return { name: String(invoke.functionName), args: invoke.args };
}

const signedCall = {
  requestId: 'req-0123456789abcdef',
  from,
  to,
  amount: 1.5,
  nonce: 42,
  expiresAt: 1800000600,
  signature: SIGNATURE,
};

describe('settleSigned', () => {
  test('builds one settle_signed call with every field typed for the contract', async () => {
    const server = makeServer();
    const hash = await makeSettlement(server).settleSigned(signedCall);
    expect(hash).toBe(HASH);

    const tx = server.prepareTransaction.mock.calls[0][0];
    const { name, args } = invocation(tx);
    expect(name).toBe('settle_signed');
    expect(args).toHaveLength(8);
    expect(StellarSdk.scValToNative(args[0])).toBe('req-0123456789abcdef');
    expect(StellarSdk.scValToNative(args[1])).toBe(from);
    expect(StellarSdk.scValToNative(args[2])).toBe(to);
    expect(StellarSdk.scValToNative(args[3])).toBe(StellarSdk.Asset.native().contractId(PASSPHRASE));
    expect(StellarSdk.scValToNative(args[4])).toBe(15000000n);
    expect(StellarSdk.scValToNative(args[5])).toBe(42n);
    expect(StellarSdk.scValToNative(args[6])).toBe(1800000600n);
    expect(Buffer.from(StellarSdk.scValToNative(args[7])).equals(SIGNATURE)).toBe(true);
  });

  test('uses the sender as the transaction source and signs with the settlement signer', async () => {
    const server = makeServer();
    await makeSettlement(server).settleSigned(signedCall);
    expect(server.getAccount).toHaveBeenCalledWith(from);
    const sent = server.sendTransaction.mock.calls[0][0];
    expect(sent.source).toBe(from);
    expect(sent.signatures).toHaveLength(1);
  });

  test('accepts the signature as base64 text', async () => {
    const server = makeServer();
    await makeSettlement(server).settleSigned({ ...signedCall, signature: SIGNATURE.toString('base64') });
    const { args } = invocation(server.prepareTransaction.mock.calls[0][0]);
    expect(Buffer.from(StellarSdk.scValToNative(args[7])).equals(SIGNATURE)).toBe(true);
  });

  test('accepts the nonce as a string or a bigint', async () => {
    const server = makeServer();
    const settlement = makeSettlement(server);
    await settlement.settleSigned({ ...signedCall, nonce: '42' });
    await settlement.settleSigned({ ...signedCall, nonce: 42n, expiresAt: '1800000600' });
    const first = invocation(server.prepareTransaction.mock.calls[0][0]).args;
    const second = invocation(server.prepareTransaction.mock.calls[1][0]).args;
    expect(StellarSdk.scValToNative(first[5])).toBe(42n);
    expect(StellarSdk.scValToNative(second[5])).toBe(42n);
    expect(StellarSdk.scValToNative(second[6])).toBe(1800000600n);
  });

  test('wraps the transaction in a fee bump paid by the sponsor', async () => {
    const server = makeServer();
    const result = await makeSettlement(server, { getFeeBumpSigner: () => sponsor }).settleSignedDetailed(signedCall);
    expect(result.feeBumped).toBe(true);
    const sent = server.sendTransaction.mock.calls[0][0];
    expect(sent.feeSource).toBe(sponsor.publicKey());
  });

  test('refuses before signing when the estimated fee is above the cap', async () => {
    const server = makeServer({
      prepareTransaction: jest.fn(async (tx) =>
        StellarSdk.TransactionBuilder.cloneFrom(tx, { fee: '5000', networkPassphrase: PASSPHRASE }).build()
      ),
    });
    const settlement = makeSettlement(server, { feeCapStroops: '1000' });
    await expect(settlement.settleSigned(signedCall)).rejects.toMatchObject({ code: 'fee-cap-exceeded' });
    expect(server.sendTransaction).not.toHaveBeenCalled();
  });

  test.each([
    ['Error(Contract, #1)', 'invalid-amount'],
    ['Error(Contract, #2)', 'already-settled'],
    ['Error(Contract, #4)', 'contract-paused'],
    ['Error(Contract, #5)', 'over-cap'],
    ['Error(Contract, #9)', 'key-not-registered'],
    ['Error(Contract, #11)', 'signature-expired'],
    ['Error(Contract, #12)', 'expiry-too-far'],
    ['Error(Contract, #13)', 'nonce-used'],
    ['Error(Crypto, InvalidInput)', 'invalid-signature'],
  ])('maps the simulation failure %s to %s without submitting', async (message, code) => {
    const server = makeServer({
      prepareTransaction: jest.fn(async () => {
        throw new Error(`HostError: ${message}`);
      }),
    });
    await expect(makeSettlement(server).settleSigned(signedCall)).rejects.toMatchObject({ code });
    expect(server.sendTransaction).not.toHaveBeenCalled();
  });

  test('rejects a signature that is not 64 bytes before touching the network', async () => {
    const server = makeServer();
    await expect(
      makeSettlement(server).settleSigned({ ...signedCall, signature: Buffer.alloc(10).toString('base64') })
    ).rejects.toMatchObject({ code: 'malformed-signature' });
    await expect(makeSettlement(server).settleSigned({ ...signedCall, signature: '' })).rejects.toMatchObject({
      code: 'malformed-signature',
    });
    expect(server.getAccount).not.toHaveBeenCalled();
  });

  test.each([
    ['negative nonce', { nonce: -1 }, 'invalid-nonce'],
    ['fractional nonce', { nonce: '1.5' }, 'invalid-nonce'],
    ['text nonce', { nonce: 'abc' }, 'invalid-nonce'],
    ['nonce above 64 bits', { nonce: '18446744073709551616' }, 'invalid-nonce'],
    ['negative expiry', { expiresAt: -5 }, 'invalid-expiry'],
    ['text expiry', { expiresAt: 'soon' }, 'invalid-expiry'],
  ])('rejects %s', async (_name, change, code) => {
    const server = makeServer();
    await expect(makeSettlement(server).settleSigned({ ...signedCall, ...change })).rejects.toMatchObject({ code });
    expect(server.getAccount).not.toHaveBeenCalled();
  });

  test('reports a confirmation timeout together with the transaction hash', async () => {
    const server = makeServer({ getTransaction: jest.fn(async () => ({ status: 'NOT_FOUND' })) });
    await expect(makeSettlement(server).settleSigned(signedCall)).rejects.toMatchObject({
      code: 'confirmation-timeout',
      txHash: HASH,
    });
  });
});

describe('registerKey', () => {
  test('builds a register_key call with the account and its raw public key', async () => {
    const server = makeServer();
    const hash = await makeSettlement(server).registerKey({ account: from, publicKey: from });
    expect(hash).toBe(HASH);

    const tx = server.prepareTransaction.mock.calls[0][0];
    const { name, args } = invocation(tx);
    expect(name).toBe('register_key');
    expect(args).toHaveLength(2);
    expect(StellarSdk.scValToNative(args[0])).toBe(from);
    expect(Buffer.from(StellarSdk.scValToNative(args[1])).equals(StellarSdk.StrKey.decodeEd25519PublicKey(from))).toBe(true);
    expect(tx.source).toBe(from);
  });

  test('can register a different signing key for the account', async () => {
    const server = makeServer();
    await makeSettlement(server).registerKey({ account: from, publicKey: to });
    const { args } = invocation(server.prepareTransaction.mock.calls[0][0]);
    expect(Buffer.from(StellarSdk.scValToNative(args[1])).equals(StellarSdk.StrKey.decodeEd25519PublicKey(to))).toBe(true);
  });

  test('rejects a public key that is not a Stellar account address', async () => {
    const server = makeServer();
    await expect(makeSettlement(server).registerKey({ account: from, publicKey: 'nope' })).rejects.toMatchObject({
      code: 'invalid-public-key',
    });
    expect(server.getAccount).not.toHaveBeenCalled();
  });

  test('uses the fee bump when a sponsor is configured', async () => {
    const server = makeServer();
    const result = await makeSettlement(server, { getFeeBumpSigner: () => sponsor }).registerKeyDetailed({
      account: from,
      publicKey: from,
    });
    expect(result.feeBumped).toBe(true);
  });
});

describe('rotateKey', () => {
  test('builds a rotate_key call with the account and the new raw public key', async () => {
    const server = makeServer();
    const hash = await makeSettlement(server).rotateKey({ account: from, publicKey: to });
    expect(hash).toBe(HASH);
    const tx = server.prepareTransaction.mock.calls[0][0];
    const { name, args } = invocation(tx);
    expect(name).toBe('rotate_key');
    expect(args).toHaveLength(2);
    expect(StellarSdk.scValToNative(args[0])).toBe(from);
    expect(Buffer.from(StellarSdk.scValToNative(args[1])).equals(StellarSdk.StrKey.decodeEd25519PublicKey(to))).toBe(true);
    expect(tx.source).toBe(from);
  });

  test('rejects a public key that is not a Stellar account address', async () => {
    const server = makeServer();
    await expect(makeSettlement(server).rotateKey({ account: from, publicKey: 'nope' })).rejects.toMatchObject({
      code: 'invalid-public-key',
    });
    expect(server.getAccount).not.toHaveBeenCalled();
  });
});

describe('revokeKey', () => {
  test('builds a revoke_key call for the account', async () => {
    const server = makeServer();
    const hash = await makeSettlement(server).revokeKey({ account: from });
    expect(hash).toBe(HASH);
    const { name, args } = invocation(server.prepareTransaction.mock.calls[0][0]);
    expect(name).toBe('revoke_key');
    expect(args).toHaveLength(1);
    expect(StellarSdk.scValToNative(args[0])).toBe(from);
  });
});

describe('key-unchanged error', () => {
  test('maps contract error 15', () => {
    expect(contractErrorCode('HostError: Error(Contract, #15)')).toBe('key-unchanged');
  });
});

describe('getRegisteredKey', () => {
  const raw = StellarSdk.StrKey.decodeEd25519PublicKey(from);

  test('returns the registered key as a Stellar address', async () => {
    const server = makeServer({
      simulateTransaction: jest.fn(async () => ({ result: { retval: StellarSdk.xdr.ScVal.scvBytes(raw) } })),
    });
    expect(await makeSettlement(server).getRegisteredKey({ account: from })).toBe(from);
    const { name, args } = invocation(server.simulateTransaction.mock.calls[0][0]);
    expect(name).toBe('get_key');
    expect(StellarSdk.scValToNative(args[0])).toBe(from);
  });

  test('returns null when no key is registered', async () => {
    const server = makeServer({
      simulateTransaction: jest.fn(async () => ({ result: { retval: StellarSdk.xdr.ScVal.scvVoid() } })),
    });
    expect(await makeSettlement(server).getRegisteredKey({ account: from })).toBeNull();
  });

  test('returns null when the simulation has no result', async () => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({})) });
    expect(await makeSettlement(server).getRegisteredKey({ account: from })).toBeNull();
  });

  test('reports a failed simulation', async () => {
    const server = makeServer({ simulateTransaction: jest.fn(async () => ({ error: 'boom' })) });
    await expect(makeSettlement(server).getRegisteredKey({ account: from })).rejects.toMatchObject({
      code: 'simulation-failed',
    });
  });

  test('never submits anything', async () => {
    const server = makeServer({
      simulateTransaction: jest.fn(async () => ({ result: { retval: StellarSdk.xdr.ScVal.scvVoid() } })),
    });
    await makeSettlement(server).getRegisteredKey({ account: from });
    expect(server.sendTransaction).not.toHaveBeenCalled();
  });
});

describe('contractErrorCode for the v3 contract', () => {
  test.each([
    ['HostError: Error(Contract, #9)', 'key-not-registered'],
    ['HostError: Error(Contract, #10)', 'signature-required'],
    ['HostError: Error(Contract, #11)', 'signature-expired'],
    ['HostError: Error(Contract, #12)', 'expiry-too-far'],
    ['HostError: Error(Contract, #13)', 'nonce-used'],
    ['HostError: Error(Contract, #14)', 'already-migrated'],
    ['HostError: Error(Crypto, InvalidInput)', 'invalid-signature'],
  ])('%s', (message, expected) => {
    expect(contractErrorCode(message)).toBe(expected);
  });
});
