const StellarSdk = require('stellar-sdk');
const { createSettlement } = require('./Settlement');

const { Keypair, Networks, Account, Address, Asset } = StellarSdk;
const FROM = Keypair.random();
const TO = Keypair.random().publicKey();
const CONTRACT = 'CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM';

function build(server, extra = {}) {
  return createSettlement({
    StellarSdk,
    getServer: () => server,
    contractId: CONTRACT,
    networkPassphrase: Networks.TESTNET,
    getSigner: () => FROM,
    getFeeBumpSigner: () => null,
    delay: async () => {},
    pollAttempts: 2,
    pollIntervalMs: 0,
    sendAttempts: 1,
    ...extra,
  });
}

function fakeServer(overrides = {}) {
  return {
    getAccount: async () => new Account(FROM.publicKey(), '100'),
    prepareTransaction: async (tx) => tx,
    sendTransaction: jest.fn(async () => ({ status: 'PENDING', hash: 'h1' })),
    getTransaction: jest.fn(async () => ({ status: 'NOT_FOUND' })),
    ...overrides,
  };
}

const args = { requestId: 'req-1', from: FROM.publicKey(), to: TO, amount: 1 };

describe('hashes of sent transactions', () => {
  test('a network error after sending carries the hash of what was sent', async () => {
    const server = fakeServer({ sendTransaction: jest.fn(async () => { throw new Error('socket hang up'); }) });
    const err = await build(server).settleAtomicDetailed(args).catch((e) => e);
    expect(err.message).toBe('socket hang up');
    expect(err.txHashes).toHaveLength(1);
    expect(err.txHashes[0]).toMatch(/^[0-9a-f]{64}$/);
  });
  test('a confirmation timeout keeps the hash the network returned', async () => {
    const err = await build(fakeServer()).settleAtomicDetailed(args).catch((e) => e);
    expect(err.code).toBe('confirmation-timeout');
    expect(err.txHash).toBe('h1');
    expect(err.txHashes).toContain('h1');
    expect(err.txHashes).toHaveLength(2);
  });
  test('a submission the network refused has no hashes, because it can never land', async () => {
    const server = fakeServer({ sendTransaction: jest.fn(async () => ({ status: 'TRY_AGAIN_LATER' })) });
    const err = await build(server).settleAtomicDetailed(args).catch((e) => e);
    expect(err.code).toBe('submit-try-again-later');
    expect(err.txHashes).toBeUndefined();
  });
  test('an error before anything was sent has no hashes', async () => {
    const server = fakeServer({ getAccount: async () => { throw new Error('rpc down'); } });
    const err = await build(server).settleAtomicDetailed(args).catch((e) => e);
    expect(err.message).toBe('rpc down');
    expect(err.txHashes).toBeUndefined();
  });
  test('a successful settlement still returns its hash', async () => {
    const server = fakeServer({ getTransaction: async () => ({ status: 'SUCCESS' }) });
    const out = await build(server).settleAtomicDetailed(args);
    expect(out).toMatchObject({ hash: 'h1', feeBumped: false });
  });
});
