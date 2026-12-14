const COLLECTION = 'omnipay_retry_queue';
const STATUS = { PENDING: 'pending', PROCESSING: 'processing', DONE: 'done', DEAD: 'dead', REVIEW: 'review' };
const HISTORY_LIMIT = 20;

function hashesOf(error) {
  const list = [...((error && error.txHashes) || []), ...(error && error.txHash ? [error.txHash] : [])];
  return [...new Set(list.map(String))];
}

function createRetryQueue({ getDb, now = () => Date.now(), maxAttempts = 6, baseDelayMs = 30000, maxDelayMs = 15 * 60 * 1000, leaseMs = 3 * 60 * 1000, log = () => {} }) {
  const col = () => getDb().collection(COLLECTION);
  const delayFor = (attempt) => Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, attempt - 1));
  const entry = (event, detail) => ({ at: now(), event, detail: detail ? String(detail).slice(0, 200) : null });
  const trim = (history) => history.slice(-HISTORY_LIMIT);
  const errorFields = (err) => ({
    lastError: String((err && err.message) || err || '').slice(0, 300),
    lastErrorCode: (err && err.code) || null,
  });

  async function enqueue({ relayId, requestId, mode, senderId, recipientId, from, to, amount, signed, error }) {
    try {
      const at = now();
      const doc = {
        relayId: String(relayId),
        requestId: String(requestId),
        mode,
        senderId,
        recipientId,
        from,
        to,
        amount,
        signed: signed || null,
        status: STATUS.PENDING,
        attempts: 1,
        maxAttempts,
        nextAttemptAt: at + delayFor(1),
        leaseUntil: null,
        lastFailedAt: at,
        txHashes: hashesOf(error),
        ...errorFields(error),
        history: [entry('queued', error && (error.code || error.message))],
        createdAt: at,
        updatedAt: at,
      };
      const created = await getDb().runTransaction(async (tx) => {
        const ref = col().doc(doc.relayId);
        const snap = await tx.get(ref);
        if (snap.exists) return false;
        tx.set(ref, doc);
        return true;
      });
      return { ok: true, created };
    } catch (err) {
      log('error', 'retry', `Could not queue ${relayId}: ${err.message}`);
      return { ok: false, error: err.message };
    }
  }

  async function claimNext() {
    const t = now();
    const [pending, processing] = await Promise.all([
      col().where('status', '==', STATUS.PENDING).get(),
      col().where('status', '==', STATUS.PROCESSING).get(),
    ]);
    const due = [...pending.docs, ...processing.docs]
      .map((d) => d.data())
      .filter((j) => (j.status === STATUS.PENDING ? j.nextAttemptAt <= t : (j.leaseUntil || 0) <= t))
      .sort((a, b) => a.nextAttemptAt - b.nextAttemptAt);
    for (const candidate of due) {
      const claimed = await getDb().runTransaction(async (tx) => {
        const ref = col().doc(candidate.relayId);
        const snap = await tx.get(ref);
        if (!snap.exists) return null;
        const job = snap.data();
        const ready = job.status === STATUS.PENDING ? job.nextAttemptAt <= t : job.status === STATUS.PROCESSING && (job.leaseUntil || 0) <= t;
        if (!ready) return null;
        const attempts = (job.attempts || 0) + 1;
        const patch = {
          status: STATUS.PROCESSING,
          attempts,
          leaseUntil: t + leaseMs,
          claimedAt: t,
          history: trim([...(job.history || []), entry(`attempt-${attempts}`)]),
          updatedAt: t,
        };
        tx.update(ref, patch);
        return { ...job, ...patch };
      });
      if (claimed) return claimed;
    }
    return null;
  }

  async function update(relayId, build) {
    return getDb().runTransaction(async (tx) => {
      const ref = col().doc(String(relayId));
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const job = snap.data();
      const patch = { ...build(job), updatedAt: now(), leaseUntil: null };
      tx.update(ref, patch);
      return { ...job, ...patch };
    });
  }

  const complete = (relayId, { txHash, note } = {}) =>
    update(relayId, (job) => ({
      status: STATUS.DONE,
      txHash: txHash || null,
      doneAt: now(),
      history: trim([...(job.history || []), entry('done', note || txHash)]),
    }));

  const retryLater = (relayId, err) =>
    update(relayId, (job) => {
      const hashes = [...new Set([...(job.txHashes || []), ...hashesOf(err)])];
      const dead = (job.attempts || 0) >= maxAttempts;
      return {
        status: dead ? STATUS.DEAD : STATUS.PENDING,
        nextAttemptAt: now() + delayFor(job.attempts || 1),
        lastFailedAt: now(),
        txHashes: hashes,
        ...errorFields(err),
        history: trim([...(job.history || []), entry(dead ? 'gave-up' : 'retry-scheduled', (err && (err.code || err.message)) || '')]),
      };
    });

  const defer = (relayId, delayMs, note) =>
    update(relayId, (job) => ({
      status: STATUS.PENDING,
      attempts: Math.max(0, (job.attempts || 1) - 1),
      nextAttemptAt: now() + delayMs,
      history: trim([...(job.history || []), entry('waiting', note)]),
    }));

  const markDead = (relayId, err) =>
    update(relayId, (job) => ({
      status: STATUS.DEAD,
      txHashes: [...new Set([...(job.txHashes || []), ...hashesOf(err)])],
      ...errorFields(err),
      history: trim([...(job.history || []), entry('failed', (err && (err.code || err.message)) || '')]),
    }));

  const markReview = (relayId, reason) =>
    update(relayId, (job) => ({
      status: STATUS.REVIEW,
      lastError: String(reason),
      history: trim([...(job.history || []), entry('needs-review', reason)]),
    }));

  async function overview(limit = 50) {
    const snap = await col().get();
    const jobs = snap.docs.map((d) => d.data());
    const counts = { pending: 0, processing: 0, done: 0, dead: 0, review: 0 };
    for (const j of jobs) if (counts[j.status] !== undefined) counts[j.status] += 1;
    const rows = jobs
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, limit)
      .map((j) => ({
        relayId: j.relayId,
        requestId: j.requestId,
        mode: j.mode,
        amount: j.amount,
        status: j.status,
        attempts: j.attempts,
        maxAttempts: j.maxAttempts,
        nextAttemptAt: j.nextAttemptAt,
        lastError: j.lastError || null,
        lastErrorCode: j.lastErrorCode || null,
        txHash: j.txHash || null,
        createdAt: j.createdAt,
        updatedAt: j.updatedAt,
        history: j.history || [],
      }));
    return { counts, jobs: rows };
  }

  return { enqueue, claimNext, complete, retryLater, defer, markDead, markReview, overview, maxAttempts, delayFor };
}

module.exports = { createRetryQueue, COLLECTION, STATUS, hashesOf };
