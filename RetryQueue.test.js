const { createRetryQueue } = require('./RetryQueue');
const { createFakeDb } = require('./test-support/FakeFirestore');

function setup(options = {}) {
  const db = createFakeDb();
  const clock = { t: 1000000 };
  const queue = createRetryQueue({ getDb: () => db, now: () => clock.t, baseDelayMs: 1000, maxDelayMs: 8000, leaseMs: 5000, maxAttempts: 3, ...options });
  return { db, clock, queue };
}

const job = (relayId = 'r1', extra = {}) => ({
  relayId,
  requestId: `req-${relayId}`,
  mode: 'api',
  senderId: 'u1',
  recipientId: 'u2',
  from: 'GFROM',
  to: 'GTO',
  amount: 5,
  signed: null,
  error: Object.assign(new Error('soroban-submit-try-again-later'), { code: 'submit-try-again-later' }),
  ...extra,
});

describe('enqueue', () => {
  test('stores a pending job that waits for the first backoff', async () => {
    const { queue, db, clock } = setup();
    const out = await queue.enqueue(job());
    expect(out).toEqual({ ok: true, created: true });
    const doc = db.store.get('omnipay_retry_queue').get('r1');
    expect(doc).toMatchObject({ status: 'pending', attempts: 1, nextAttemptAt: clock.t + 1000, lastErrorCode: 'submit-try-again-later' });
  });
  test('keeps the tx hashes of the earlier attempts', async () => {
    const { queue, db } = setup();
    const error = Object.assign(new Error('timeout'), { code: 'confirmation-timeout', txHash: 'aaa', txHashes: ['bbb'] });
    await queue.enqueue(job('r1', { error }));
    expect(db.store.get('omnipay_retry_queue').get('r1').txHashes).toEqual(['bbb', 'aaa']);
  });
  test('does not create a second job for the same payment', async () => {
    const { queue, db } = setup();
    await queue.enqueue(job());
    const again = await queue.enqueue(job());
    expect(again).toEqual({ ok: true, created: false });
    expect(db.store.get('omnipay_retry_queue').size).toBe(1);
  });
  test('reports a storage failure instead of throwing', async () => {
    const queue = createRetryQueue({ getDb: () => ({ collection: () => ({ doc: () => ({}) }), runTransaction: async () => { throw new Error('firestore down'); } }) });
    expect(await queue.enqueue(job())).toEqual({ ok: false, error: 'firestore down' });
  });
});

describe('claimNext', () => {
  test('returns nothing before the job is due', async () => {
    const { queue } = setup();
    await queue.enqueue(job());
    expect(await queue.claimNext()).toBeNull();
  });
  test('claims a due job and counts the attempt', async () => {
    const { queue, clock } = setup();
    await queue.enqueue(job());
    clock.t += 1000;
    const claimed = await queue.claimNext();
    expect(claimed).toMatchObject({ relayId: 'r1', status: 'processing', attempts: 2 });
    expect(await queue.claimNext()).toBeNull();
  });
  test('two workers can never claim the same job', async () => {
    const { queue, clock } = setup();
    await queue.enqueue(job());
    clock.t += 1000;
    const results = await Promise.all([queue.claimNext(), queue.claimNext(), queue.claimNext()]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
  test('takes back a job whose worker stopped before the lease ended', async () => {
    const { queue, clock } = setup();
    await queue.enqueue(job());
    clock.t += 1000;
    await queue.claimNext();
    clock.t += 4000;
    expect(await queue.claimNext()).toBeNull();
    clock.t += 2000;
    const again = await queue.claimNext();
    expect(again).toMatchObject({ relayId: 'r1', attempts: 3 });
  });
  test('claims the oldest due job first', async () => {
    const { queue, clock } = setup();
    await queue.enqueue(job('a'));
    clock.t += 10;
    await queue.enqueue(job('b'));
    clock.t += 5000;
    expect((await queue.claimNext()).relayId).toBe('a');
    expect((await queue.claimNext()).relayId).toBe('b');
  });
});

describe('after an attempt', () => {
  async function claimed(options) {
    const ctx = setup(options);
    await ctx.queue.enqueue(job());
    ctx.clock.t += 1000;
    ctx.job = await ctx.queue.claimNext();
    return ctx;
  }
  test('retryLater doubles the wait each time', async () => {
    const { queue, db, clock } = await claimed();
    await queue.retryLater('r1', Object.assign(new Error('x'), { code: 'submit-error' }));
    const doc = db.store.get('omnipay_retry_queue').get('r1');
    expect(doc).toMatchObject({ status: 'pending', attempts: 2, nextAttemptAt: clock.t + 2000, lastErrorCode: 'submit-error' });
  });
  test('retryLater gives up at the attempt limit', async () => {
    const { queue, db, clock } = await claimed();
    await queue.retryLater('r1', new Error('down'));
    clock.t += 2000;
    await queue.claimNext();
    const after = await queue.retryLater('r1', new Error('still down'));
    expect(after.status).toBe('dead');
    expect(db.store.get('omnipay_retry_queue').get('r1').status).toBe('dead');
  });
  test('defer waits without using up an attempt', async () => {
    const { queue, db, clock } = await claimed();
    await queue.defer('r1', 30000, 'in flight');
    expect(db.store.get('omnipay_retry_queue').get('r1')).toMatchObject({ status: 'pending', attempts: 1, nextAttemptAt: clock.t + 30000 });
  });
  test('complete marks the job done with the hash', async () => {
    const { queue, db } = await claimed();
    await queue.complete('r1', { txHash: 'abc' });
    expect(db.store.get('omnipay_retry_queue').get('r1')).toMatchObject({ status: 'done', txHash: 'abc' });
  });
  test('review and dead end the job', async () => {
    const a = await claimed();
    await a.queue.markReview('r1', 'already-settled-hash-unknown');
    expect(a.db.store.get('omnipay_retry_queue').get('r1').status).toBe('review');
    const b = await claimed();
    await b.queue.markDead('r1', Object.assign(new Error('bad'), { code: 'over-cap' }));
    expect(b.db.store.get('omnipay_retry_queue').get('r1')).toMatchObject({ status: 'dead', lastErrorCode: 'over-cap' });
    expect(await b.queue.claimNext()).toBeNull();
  });
});

describe('overview', () => {
  test('counts jobs by status and hides the signature', async () => {
    const { queue, clock } = setup();
    await queue.enqueue(job('a', { signed: { nonce: '1', expiresAt: 9, signature: 'SECRETSIG' } }));
    await queue.enqueue(job('b'));
    clock.t += 1000;
    const claimed = await queue.claimNext();
    await queue.complete(claimed.relayId, { txHash: 'h' });
    const out = await queue.overview();
    expect(out.counts).toMatchObject({ pending: 1, done: 1 });
    expect(JSON.stringify(out)).not.toContain('SECRETSIG');
  });
});
