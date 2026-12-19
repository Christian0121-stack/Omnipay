const { STATUS } = require('./RetryQueue');

const RETRYABLE_CODES = new Set(['submit-try-again-later', 'submit-error', 'confirmation-timeout']);
const NETWORK_CODES = /^(ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|ERR_NETWORK)$/;
const RETRYABLE_TEXT = /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|socket hang up|network|fetch failed|timeout|timed out|rate.?limit|too many requests|status code (429|5\d\d)|\b(429|502|503|504)\b|temporarily|unavailable|try again/i;
const IN_FLIGHT_WINDOW_MS = 75 * 1000;

function isRetryableSettlementError(err) {
  if (!err) return false;
  const code = err.code;
  if (code === 'already-settled') return false;
  if (code && RETRYABLE_CODES.has(code)) return true;
  if (code && NETWORK_CODES.test(String(code))) return true;
  if (code) return false;
  return RETRYABLE_TEXT.test(String(err.message || ''));
}

function createFaultInjector(count) {
  let left = Math.max(0, parseInt(count, 10) || 0);
  return {
    take() {
      if (left <= 0) return null;
      left -= 1;
      const err = new Error('forced failure for testing: soroban-submit-try-again-later');
      err.code = 'submit-try-again-later';
      err.forced = true;
      return err;
    },
    remaining: () => left,
  };
}

function createRetryProcessor({ queue, getServer, settlement, finalize, giveUp, resolveHash, beforeSubmit, now = () => Date.now(), log = () => {}, inFlightWindowMs = IN_FLIGHT_WINDOW_MS }) {
  async function settleAgain(job) {
    if (beforeSubmit) await beforeSubmit(job);
    const args = { requestId: job.requestId, from: job.from, to: job.to, amount: job.amount };
    return job.signed ? settlement.settleSignedDetailed({ ...args, ...job.signed }) : settlement.settleAtomicDetailed(args);
  }

  async function attempt(job) {
    for (const hash of job.txHashes || []) {
      const seen = await getServer().getTransaction(hash);
      if (seen.status === 'SUCCESS') return { outcome: 'settled', txHash: hash, resolvedFrom: 'earlier-attempt' };
      if (seen.status === 'NOT_FOUND') {
        const wait = (job.lastFailedAt || 0) + inFlightWindowMs - now();
        if (wait > 0) return { outcome: 'wait', delayMs: wait };
      }
    }
    try {
      const done = await settleAgain(job);
      return { outcome: 'settled', txHash: done.hash, feeBumped: done.feeBumped, feeStroops: done.feeStroops };
    } catch (err) {
      if (err.code !== 'already-settled') throw err;
      const found = resolveHash ? await resolveHash(job.requestId) : null;
      if (found) return { outcome: 'settled', txHash: found, resolvedFrom: 'already-settled' };
      return { outcome: 'review', reason: 'already-settled-hash-unknown' };
    }
  }

  async function runOne(job, summary) {
    if (job.attempts > queue.maxAttempts) {
      await queue.markDead(job.relayId, { code: 'retry-exhausted', message: 'retry-exhausted' });
      await giveUp(job, { code: 'retry-exhausted', message: 'retry-exhausted' }, 'retry-exhausted');
      summary.dead += 1;
      return;
    }
    let result;
    try {
      result = await attempt(job);
    } catch (err) {
      if (!isRetryableSettlementError(err)) {
        const reason = err.code || 'settlement-failed';
        await queue.markDead(job.relayId, err);
        await giveUp(job, err, reason);
        summary.dead += 1;
        log('warn', 'retry', `Job ${job.relayId} stopped: ${reason}`);
        return;
      }
      const after = await queue.retryLater(job.relayId, err);
      if (after && after.status === STATUS.DEAD) {
        await giveUp(job, err, 'retry-exhausted');
        summary.dead += 1;
        log('warn', 'retry', `Job ${job.relayId} gave up after ${job.attempts} attempts`);
      } else {
        summary.retried += 1;
        log('info', 'retry', `Job ${job.relayId} will try again (${err.code || err.message})`);
      }
      return;
    }
    if (result.outcome === 'wait') {
      await queue.defer(job.relayId, result.delayMs, 'earlier attempt may still be in flight');
      summary.waited += 1;
      return;
    }
    if (result.outcome === 'review') {
      await queue.markReview(job.relayId, result.reason);
      summary.review += 1;
      log('warn', 'retry', `Job ${job.relayId} needs review: ${result.reason}`);
      return;
    }
    try {
      await finalize(job, result);
    } catch (err) {
      await queue.retryLater(job.relayId, { code: 'finalize-failed', message: err.message, txHash: result.txHash });
      summary.retried += 1;
      log('error', 'retry', `Job ${job.relayId} settled on chain but could not be finished: ${err.message}`);
      return;
    }
    await queue.complete(job.relayId, { txHash: result.txHash, note: result.resolvedFrom || 'settled' });
    summary.settled += 1;
    log('ok', 'retry', `Job ${job.relayId} settled on attempt ${job.attempts}`);
  }

  async function runCycle({ limit = 5 } = {}) {
    const summary = { claimed: 0, settled: 0, retried: 0, dead: 0, review: 0, waited: 0 };
    for (let i = 0; i < limit; i += 1) {
      const job = await queue.claimNext();
      if (!job) break;
      summary.claimed += 1;
      try {
        await runOne(job, summary);
      } catch (err) {
        log('error', 'retry', `Job ${job.relayId} crashed: ${err.message}`);
      }
    }
    return summary;
  }

  let timer = null;
  let running = false;
  function start({ intervalMs = 5000 } = {}) {
    if (timer) return;
    timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await runCycle();
      } catch (err) {
        log('error', 'retry', `Retry cycle failed: ${err.message}`);
      } finally {
        running = false;
      }
    }, intervalMs);
    if (timer.unref) timer.unref();
  }
  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { runCycle, start, stop };
}

module.exports = { createRetryProcessor, createFaultInjector, isRetryableSettlementError };
