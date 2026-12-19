const { createRetryQueue } = require('./RetryQueue');
const { createRetryProcessor, createFaultInjector, isRetryableSettlementError } = require('./RetryProcessor');
const { createFakeDb } = require('./test-support/FakeFirestore');

const coded = (code, message) => Object.assign(new Error(message || code), { code });

function setup({ settle, chain = {}, resolveHash, beforeSubmit, maxAttempts = 4 } = {}) {
  const db = createFakeDb();
  const clock = { t: 5000000 };
  const queue = createRetryQueue({ getDb: () => db, now: () => clock.t, baseDelayMs: 1000, maxDelayMs: 8000, leaseMs: 5000, maxAttempts });
  const settledOnChain = new Map();
  const calls = [];
  const settlement = {
    settleAtomicDetailed: jest.fn(async (args) => {
      calls.push(args);
      if (settle) return settle(args, settledOnChain);
      if (settledOnChain.has(args.requestId)) throw coded('already-settled', 'Error(Contract, #2)');
      settledOnChain.set(args.requestId, `hash-${args.requestId}`);
      return { hash: `hash-${args.requestId}`, feeBumped: true, feeStroops: '100' };
    }),
    settleSignedDetailed: jest.fn(async (args) => ({ hash: `signed-${args.requestId}`, feeBumped: false })),
  };
  const server = { getTransaction: jest.fn(async (hash) => ({ status: chain[hash] || 'NOT_FOUND' })) };
  const finalized = [];
  const gaveUp = [];
  const processor = createRetryProcessor({
    queue,
    getServer: () => server,
    settlement,
    finalize: jest.fn(async (job, result) => finalized.push({ relayId: job.relayId, ...result })),
    giveUp: jest.fn(async (job, err, reason) => gaveUp.push({ relayId: job.relayId, reason })),
    resolveHash,
    beforeSubmit,
    now: () => clock.t,
  });
  const add = (relayId = 'r1', error = coded('submit-try-again-later'), extra = {}) =>
    queue.enqueue({ relayId, requestId: `req-${relayId}`, mode: 'api', senderId: 'u1', recipientId: 'u2', from: 'GA', to: 'GB', amount: 5, signed: null, error, ...extra });
  const docOf = (id = 'r1') => db.store.get('omnipay_retry_queue').get(id);
  return { db, clock, queue, settlement, server, processor, finalized, gaveUp, add, docOf, settledOnChain, calls };
}

describe('isRetryableSettlementError', () => {
  test.each([
    ['submit-try-again-later', true],
    ['submit-error', true],
    ['confirmation-timeout', true],
    ['ECONNRESET', true],
    ['already-settled', false],
    ['over-cap', false],
    ['contract-paused', false],
    ['invalid-signature', false],
    ['signature-expired', false],
    ['nonce-used', false],
    ['transaction-failed', false],
    ['fee-cap-exceeded', false],
  ])('code %s', (code, expected) => {
    expect(isRetryableSettlementError(coded(code))).toBe(expected);
  });
  test('uncoded network errors retry, other uncoded errors do not', () => {
    expect(isRetryableSettlementError(new Error('Request failed with status code 503'))).toBe(true);
    expect(isRetryableSettlementError(new Error('fetch failed'))).toBe(true);
    expect(isRetryableSettlementError(new Error('Cannot read properties of undefined'))).toBe(false);
  });
});

describe('forced failures', () => {
  test('fail the requested number of times and then stop', () => {
    const faults = createFaultInjector('2');
    expect(faults.take().code).toBe('submit-try-again-later');
    expect(faults.take().forced).toBe(true);
    expect(faults.take()).toBeNull();
    expect(createFaultInjector(undefined).take()).toBeNull();
  });
});

describe('retry cycle', () => {
  test('settles a queued payment once the network answers', async () => {
    const ctx = setup();
    await ctx.add();
    expect((await ctx.processor.runCycle()).claimed).toBe(0);
    ctx.clock.t += 1000;
    const out = await ctx.processor.runCycle();
    expect(out).toMatchObject({ claimed: 1, settled: 1 });
    expect(ctx.finalized).toEqual([expect.objectContaining({ relayId: 'r1', txHash: 'hash-req-r1' })]);
    expect(ctx.docOf()).toMatchObject({ status: 'done', txHash: 'hash-req-r1' });
  });

  test('forced-failure demo: two failures, then exactly one settlement', async () => {
    const faults = createFaultInjector(2);
    const ctx = setup({ beforeSubmit: () => { const f = faults.take(); if (f) throw f; } });
    await ctx.add();
    const seen = [];
    for (let i = 0; i < 4; i += 1) {
      ctx.clock.t += 10000;
      seen.push(await ctx.processor.runCycle());
    }
    expect(seen.map((s) => [s.retried, s.settled])).toEqual([[1, 0], [1, 0], [0, 1], [0, 0]]);
    expect(ctx.finalized).toHaveLength(1);
    expect(ctx.settledOnChain.size).toBe(1);
    expect(ctx.settlement.settleAtomicDetailed).toHaveBeenCalledTimes(1);
    expect(ctx.docOf().attempts).toBe(4);
  });

  test('an earlier attempt that did land is finished without sending again', async () => {
    const ctx = setup({ chain: { earlier: 'SUCCESS' } });
    await ctx.add('r1', Object.assign(coded('confirmation-timeout'), { txHash: 'earlier' }));
    ctx.clock.t += 1000;
    const out = await ctx.processor.runCycle();
    expect(out.settled).toBe(1);
    expect(ctx.settlement.settleAtomicDetailed).not.toHaveBeenCalled();
    expect(ctx.finalized[0]).toMatchObject({ txHash: 'earlier', resolvedFrom: 'earlier-attempt' });
  });

  test('waits while an earlier attempt could still be included', async () => {
    const ctx = setup();
    await ctx.add('r1', Object.assign(coded('confirmation-timeout'), { txHash: 'pending-hash' }));
    ctx.clock.t += 1000;
    const out = await ctx.processor.runCycle();
    expect(out).toMatchObject({ waited: 1, settled: 0 });
    expect(ctx.settlement.settleAtomicDetailed).not.toHaveBeenCalled();
    expect(ctx.docOf()).toMatchObject({ status: 'pending', attempts: 1 });
    ctx.clock.t += 80000;
    const next = await ctx.processor.runCycle();
    expect(next.settled).toBe(1);
    expect(ctx.settlement.settleAtomicDetailed).toHaveBeenCalledTimes(1);
  });

  test('an earlier attempt that failed on chain is sent again', async () => {
    const ctx = setup({ chain: { bad: 'FAILED' } });
    await ctx.add('r1', Object.assign(coded('confirmation-timeout'), { txHash: 'bad' }));
    ctx.clock.t += 1000;
    expect((await ctx.processor.runCycle()).settled).toBe(1);
    expect(ctx.settlement.settleAtomicDetailed).toHaveBeenCalledTimes(1);
  });

  test('already settled on the contract: uses the recorded hash and does not settle again', async () => {
    const ctx = setup({ resolveHash: async () => 'found-hash' });
    ctx.settledOnChain.set('req-r1', 'found-hash');
    await ctx.add();
    ctx.clock.t += 1000;
    const out = await ctx.processor.runCycle();
    expect(out.settled).toBe(1);
    expect(ctx.finalized[0]).toMatchObject({ txHash: 'found-hash', resolvedFrom: 'already-settled' });
    expect(ctx.settledOnChain.size).toBe(1);
  });

  test('already settled but the hash is not known: sends the job to review', async () => {
    const ctx = setup({ resolveHash: async () => null });
    ctx.settledOnChain.set('req-r1', 'x');
    await ctx.add();
    ctx.clock.t += 1000;
    const out = await ctx.processor.runCycle();
    expect(out.review).toBe(1);
    expect(ctx.docOf()).toMatchObject({ status: 'review', lastError: 'already-settled-hash-unknown' });
    expect(ctx.finalized).toHaveLength(0);
  });

  test('a contract rejection ends the job and tells the user', async () => {
    const ctx = setup({ settle: async () => { throw coded('over-cap'); } });
    await ctx.add();
    ctx.clock.t += 1000;
    const out = await ctx.processor.runCycle();
    expect(out.dead).toBe(1);
    expect(ctx.gaveUp).toEqual([{ relayId: 'r1', reason: 'over-cap' }]);
    expect(ctx.docOf().status).toBe('dead');
  });

  test('gives up after the attempt limit', async () => {
    const ctx = setup({ maxAttempts: 3, settle: async () => { throw coded('submit-error'); } });
    await ctx.add();
    for (let i = 0; i < 5; i += 1) {
      ctx.clock.t += 20000;
      await ctx.processor.runCycle();
    }
    expect(ctx.gaveUp).toEqual([{ relayId: 'r1', reason: 'retry-exhausted' }]);
    expect(ctx.docOf()).toMatchObject({ status: 'dead', attempts: 3 });
    expect(ctx.settlement.settleAtomicDetailed).toHaveBeenCalledTimes(2);
  });

  test('a signed payment is sent again with its original signature', async () => {
    const ctx = setup();
    await ctx.add('r1', coded('submit-error'), { signed: { nonce: '7', expiresAt: 99, signature: 'sig' } });
    ctx.clock.t += 1000;
    await ctx.processor.runCycle();
    expect(ctx.settlement.settleSignedDetailed).toHaveBeenCalledWith({ requestId: 'req-r1', from: 'GA', to: 'GB', amount: 5, nonce: '7', expiresAt: 99, signature: 'sig' });
  });

  test('if finishing the payment fails, the next cycle finishes it without settling again', async () => {
    const ctx = setup();
    let fail = true;
    const finalize = jest.fn(async (job, result) => {
      if (fail) throw new Error('firestore down');
      ctx.finalized.push({ relayId: job.relayId, ...result });
    });
    const processor = createRetryProcessor({
      queue: ctx.queue,
      getServer: () => ({ getTransaction: async () => ({ status: 'SUCCESS' }) }),
      settlement: ctx.settlement,
      finalize,
      giveUp: async () => {},
      now: () => ctx.clock.t,
    });
    await ctx.add();
    ctx.clock.t += 1000;
    await processor.runCycle();
    expect(ctx.docOf().txHashes).toContain('hash-req-r1');
    fail = false;
    ctx.clock.t += 20000;
    await processor.runCycle();
    expect(ctx.finalized).toHaveLength(1);
    expect(ctx.settledOnChain.size).toBe(1);
    expect(ctx.docOf().status).toBe('done');
  });

  test('two workers running together settle one payment once', async () => {
    const ctx = setup();
    await ctx.add();
    ctx.clock.t += 1000;
    const [a, b] = await Promise.all([ctx.processor.runCycle(), ctx.processor.runCycle()]);
    expect(a.settled + b.settled).toBe(1);
    expect(ctx.settledOnChain.size).toBe(1);
    expect(ctx.finalized).toHaveLength(1);
  });
});
