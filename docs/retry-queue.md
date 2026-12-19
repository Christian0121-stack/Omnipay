# Durable retry queue

A payment can fail for a reason that has nothing to do with the payment: the RPC is busy, the network drops, or the transaction is not confirmed in time. OmniPay does not drop such a payment. It puts it in a queue stored in Firestore, retries it with a growing delay, and makes sure it can never be settled twice.

## What is retried, and what is not

| Failure | What happens |
|---|---|
| `submit-try-again-later`, `submit-error`, `confirmation-timeout`, network and 5xx errors | Queued and retried |
| Rejected by the contract (`over-cap`, `contract-paused`, `invalid-signature`, `signature-expired`, `nonce-used`, `key-not-registered` and the other contract errors) | Not retried. The payment fails at once, as before |
| `already-settled` on the first attempt | Not retried. Reported as `duplicate-request`, as before |
| A transaction that failed on chain (`transaction-failed`) | Not retried |

## How it works

1. `executeSend` tries to settle the payment. If it fails for a temporary reason, a job is written to `omnipay_retry_queue`. The job id is the relay id, so one payment can only ever have one job.
2. The relay record moves to the new status `queued`. The user is told that the payment is queued: an SMS for SMS payments, and HTTP 202 `{ queued: true }` for the API. The signed request stays claimed (status `queued`), so the same request cannot be sent in again.
3. A worker polls the queue every 5 seconds. It takes a job with a transaction, which sets a lease on it. A second worker, or a restarted server, cannot take the same job until the lease ends.
4. Each failed attempt doubles the delay, starting at 30 seconds, up to 15 minutes. After 6 attempts the job is marked `dead`, the relay record becomes `failed` with `retry-exhausted`, and the user gets an SMS that nothing was deducted.
5. When an attempt succeeds, the payment is finished exactly as a normal one: relay status `settled`, balances, transaction history and confirmation SMS.

Because the queue is in Firestore, jobs survive a server restart or a redeploy.

## Why a payment cannot be settled twice

Three layers:

- **One job per payment.** The job id is the relay id, and creating it is a transaction that does nothing if the job exists.
- **Check before sending again.** Every transaction that was sent is remembered by hash. Before a retry, the worker asks the network about each one. If one already succeeded, the payment is finished with that hash and nothing is sent. If one is not found and could still be included (a transaction is only valid for 60 seconds), the worker waits instead of sending.
- **The contract.** The contract refuses a request id it has already settled (`already-settled`). If a retry hits that, the worker looks up the recorded hash from the indexed chain events. If it cannot be found, the job goes to `review` instead of guessing, and the reconciliation page flags the payment.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `RETRY_QUEUE` | `on` | Set to `off` to switch the queue off |
| `RETRY_MAX_ATTEMPTS` | `6` | Attempts, including the first one |
| `RETRY_BASE_DELAY_MS` | `30000` | First wait. It doubles each time |
| `RETRY_POLL_MS` | `5000` | How often the worker looks for jobs |
| `FORCE_SETTLE_FAILURES` | `0` | Testing only. Fails the next N settlement attempts. Ignored when `NODE_ENV=production` |

The queue only works with `SETTLEMENT_MODE=v2`.

## Dashboard

`/retry-queue.html` shows the jobs: waiting, working, settled after retry, gave up, needs review. Each job lists its attempts, last error, and the transaction when it settled. The data comes from `GET /api/admin/retry-queue`, which needs the admin key.

## Forced-failure demo

Run a local server that fails the first 2 settlement attempts, and waits 5 seconds between retries:

```
FORCE_SETTLE_FAILURES=2 RETRY_BASE_DELAY_MS=5000 node server.js
```

Send a payment. The first attempt fails and the payment is queued. The retry fails once more. The third attempt settles. Check that:

- `/retry-queue.html` shows one job with 3 attempts and the result hash;
- the relay record has the history `queued`, `confirmed`, `settled`;
- Stellar Expert shows one settlement for the request id, and `node scripts/run-indexer.js` reports it as matched.

## Tests

`RetryQueue.test.js` (15), `RetryProcessor.test.js` (26) and `Settlement.hashes.test.js` (5) cover the queue, the retry rules, the forced failures, two workers at the same time, and the hashes of sent transactions.

## Result of the forced-failure demo (2026-12-15)

A local server was started with `FORCE_SETTLE_FAILURES=2` and `RETRY_BASE_DELAY_MS=5000`. A 5 XLM payment was sent between two test accounts through the signed API.

| Time (UTC+8) | Event |
|---|---|
| 03:31:42 | The request was accepted |
| 03:31:44 | Attempt 1 failed (forced): the payment was queued |
| 03:31:58 | Attempt 2 failed (forced): a new try was scheduled |
| 03:32:19 | Attempt 3 settled on chain |
| 03:32:21 | The job was marked done after 3 of 6 attempts |

Request `5f87f550cc7e6328ec…`, transaction `24f1a84cd3b0…`.

After the run, `node scripts/run-indexer.js` reported 143 of 143 payments matched (100%) and the number of chain-only events unchanged at 2 (the two key rotation payments). A second settlement of the same request would have shown up as one more chain-only event, so the payment was settled once.

A later payment of 11 XLM went through the normal path without the queue, because the forced failures were used up.

This was shown on the online (signed API) path. The SMS path uses the same queue and is covered by the unit tests, but it was not run live.
