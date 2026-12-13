# OmniPay Sprint 2 Week 4 Plan

Scope for Week 4 of Sprint 2: harden the v3 settlement flow, prove it with evidence, and prepare the final submission.

## 1. getEvents indexer and reconciliation
- Read contract events from Stellar Testnet with `getEvents` and store them in Firestore.
- Compare every indexed event with the relay record of the same payment.
- Target: reconcile 100% of 50 or more payments.
- Show one deliberate mismatch and flag it on the admin dashboard.

## 2. Durable retry queue
- Move failed Soroban submissions into a Firestore-backed retry queue.
- Retries must not settle a payment twice (nonce and requestId checks stay in force).
- Demo: force a failure, show the retry, and show a single settlement.

## 3. Negative-path testing
Cases to cover and record, each with the expected rejection:
- tampered payload
- expired message
- replayed message
- over-cap amount
- paused contract
- unregistered key

## 4. Security checks
- Run `cargo clippy` and `cargo audit` on the contract.
- Run `npm audit` and fix or document every high and critical finding (baseline: 2 high, 2 critical).

## 5. Fee-bump evidence
- At least 20 fee-bump payments, each verifiable on Stellar Expert.

## 6. Documentation and submission
- Update the technical documentation and add sequence diagrams.
- Prepare the Audit-Readiness Pack.
- Record a public demo video of 3 to 5 minutes.
- Build the final evidence index with hashes and links.

## Order of work
1. Indexer and reconciliation
2. Retry queue
3. Negative-path tests
4. Security scans and fixes
5. Fee-bump payments
6. Docs, diagrams, demo video, evidence index

## Done when
Every item above has evidence in the repo or a link to it, and the Week 4 proof of deliverables is submitted.
