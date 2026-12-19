# Sprint 2, Week 4 evidence index

Team THE MOON PROJECT, Stellar Philippines chapter, Instawards Sprint 2. Branch `sprint-2-week-4`. The live service at `omnipay.website` deploys from that branch, so the Week 4 pages and endpoints are live there. `/reconciliation.html` and `/retry-queue.html` ask for the admin key.

## Deliverables

| # | Deliverable | Evidence | Where |
| --- | --- | --- | --- |
| 1 | getEvents indexer and reconciliation | 141 of 141 matched on 2026-12-14 and 143 of 143 on a later run, 2 orphan events explained, a deliberate 55 to 56 mismatch flagged and restored | [`reconciliation.md`](reconciliation.md), `Indexer.js`, `public/reconciliation.html` |
| 2 | Durable retry queue | A payment with two forced failures settled on the third attempt with no duplicate settlement | [`retry-queue.md`](retry-queue.md), `RetryQueue.js`, `RetryProcessor.js`, `public/retry-queue.html` |
| 3 | Negative-path tests | Tampered, expired, replayed, over-cap, paused and unregistered or revoked key cases, each with its test | [`negative-paths.md`](negative-paths.md) |
| 4 | clippy, cargo audit, npm audit and fixes | clippy with no warnings, cargo audit from 5 to 2 vulnerabilities, npm audit from 2 high and 2 critical to none | [`audit-readiness.md`](audit-readiness.md), [`npm-audit-week4-before.txt`](npm-audit-week4-before.txt), [`npm-audit-week4-after.txt`](npm-audit-week4-after.txt) |
| 5 | Documentation, sequence diagrams, Audit-Readiness Pack, demo video, evidence index | See below | See below |

## Test counts

| Suite | Result |
| --- | --- |
| Contract tests (`cargo test`) | 84 passed, 0 failed (30 + 8 + 11 + 35) |
| JavaScript tests (`npm test`) | 15 suites, 368 passed, 5 skipped. The 5 skipped are live relay tests that run only with `RUN_LIVE_SMS_TESTS=true` |

## Documentation

| Item | Where |
| --- | --- |
| README with the Week 4 section | [`README.md`](../README.md) |
| API documentation with the two admin endpoints, the `202 queued` answer and the `queued` status | [`API_DOCUMENTATION.md`](../API_DOCUMENTATION.md) |
| Sequence diagrams (SMS payment, signed payment, retry queue, reconciliation, key rotation) | [`sequence-diagrams.md`](sequence-diagrams.md) |
| Architecture diagram | [`architecture.md`](architecture.md) |
| Audit-Readiness Pack | [`audit-readiness.md`](audit-readiness.md) |

## On chain references

| Item | Value |
| --- | --- |
| Contract (Testnet) | `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM` |
| `rotate_key` transaction | `5c0ccc81c88ecc4898c527522e28630f8532a86829ac03966e13e887c5323ee6` (ledger 6186856) |
| Contract tag | `contract-v3` |

## Public demo video

https://drive.google.com/file/d/1M5ISP6j-owfi2LNVMnorkmBJMfsM2VKF/view?usp=sharing

## Not covered

- The over-cap and paused cases are covered by contract tests and were not run on Testnet.
- The 2 remaining `cargo audit` advisories and the 18 moderate `npm audit` findings are explained in [`audit-readiness.md`](audit-readiness.md).
