# Event indexer and reconciliation

OmniPay does not take its own records on trust. Every payment the relay marks as `settled` is checked against the `settled` event that the Soroban contract emitted on Stellar Testnet. This document explains how that check works, how to run it, and what it found.

Contract: `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM`

## What was built

| Part | File |
|---|---|
| Event indexer and reconciler | `Indexer.js` |
| Direct RPC client | `RpcClient.js` |
| Command line runner | `scripts/run-indexer.js` |
| Admin endpoint | `ReconciliationApi.js` (`GET /api/admin/reconciliation`, admin key required) |
| Dashboard page | `public/reconciliation.html` and `public/reconciliation.js` |
| Deliberate mismatch demo | `scripts/mismatch-demo.js` |

Tests: `Indexer.test.js` (19), `RpcClient.test.js` (5), `ReconciliationApi.test.js` (3), `mismatch-demo.test.js` (4).

## How it works

1. The indexer reads the contract's events from the Soroban RPC `getEvents` method. It reads the ledger range in windows of 5,000 ledgers, because the RPC only scans part of a range per request. Events are stored once, keyed by event id, so running it again does not create duplicates.
2. The reconciler compares each relay record whose status is `settled` with the chain event that has the same transaction hash. It checks:
   - the amount, compared in stroops (no rounding);
   - the recipient, when the relay record holds a wallet address;
   - the sender, using the wallet registered for that user.
3. Every row gets one status:

| Status | Meaning |
|---|---|
| `matched` | The chain event agrees with the relay record. |
| `mismatch` | The chain event exists but a field differs (reason is listed). |
| `missing_on_chain` | The relay says settled, but there is no settled event for that hash. |
| `orphan_chain_event` | A settled event exists on chain with no relay record. |
| `status_mismatch` | A chain event exists but the relay record is not settled. |
| `not_checked` | The payment is older than the events the RPC still holds. It is not judged. |

Results are saved in Firestore: `omnipay_chain_events`, `omnipay_reconciliation`, `omnipay_reconciliation_runs` and `omnipay_indexer_state`. The dashboard shows the latest run and every flagged row, with a link to Stellar Expert for each transaction.

## How to run it

```
node scripts/run-indexer.js --no-write    # dry run, nothing is saved
node scripts/run-indexer.js               # saves events and results
node server.js                            # then open /reconciliation.html
```

## Result on 2026-12-14

- Events read from the chain: 147 (143 `settled`, 1 `upgraded`, 1 `key_set`, 1 `key_rot`, 1 `key_gone`).
- Payments checked: 141. Matched: 141 (100%). Mismatch: 0. Missing on chain: 0.
- Not checked: 295, because they are older than the oldest event the public RPC keeps (about 7 days, here from 2026-12-07 10:50 UTC).
- Orphan chain events: 2. They are explained below.

### The two orphan events

Both come from the key rotation demo (`scripts/key-rotation-demo.js`), which calls the contract directly and does not go through the relay, so there is no relay record for them.

| Request id | Ledger | Time (UTC) | Transaction |
|---|---|---|---|
| `rot-mxiecewx-0001` | 6186855 | 2026-12-11 02:58:46 | `971ade82d39041624a349b1c6682376d8e1a9eb4271df972b00ed5ad43b54833` |
| `rot-mxiecewx-0003` | 6186857 | 2026-12-11 02:58:56 | `41aa6416d5d8d32719741f24653356ba1a05465e3d16716639139f8709ed25c2` |

Both are `settle_signed` calls of 1 XLM from the same account. In the demo script these are the two attempts that the contract should accept: a signature from the registered key (`-0001`) and a signature from the new key after rotation (`-0003`). The other four attempts (old key, expired, unregistered, revoked key) are meant to be rejected and so produce no `settled` event.

## Deliberate mismatch demo

To show that the reconciler really catches a difference, one relay record was changed on purpose and then restored:

1. `node scripts/mismatch-demo.js apply` raised the amount of relay record `qCyKGEgHNoRz3o6wI49p` from 55 to 56. The chain still holds 55.
2. `node scripts/run-indexer.js` reported Mismatch: 1, reason `amount`, and Matched: 140 (99.29%).
3. The dashboard flagged it as "amount relay 56 / chain 55".
4. `node scripts/mismatch-demo.js restore` put the amount back to 55, and the next run returned to 141 of 141 matched (100%).

The original value is stored before the change, so it is always restored exactly.

## Limits

- The public RPC keeps about 7 days of events. Events that were indexed stay in Firestore, but payments older than the first indexed event are marked `not_checked`, never `matched`.
- The check runs when someone runs the script. It is not scheduled, and the dashboard shows the result of the latest run, not live data.
- Only relay records with status `settled` for this contract are reconciled.
