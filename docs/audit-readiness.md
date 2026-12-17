# OmniPay Audit-Readiness Pack (Sprint 2, Week 4)

This pack collects what a reviewer needs to start looking at OmniPay: what the contract does, which checks were run and what they found, what is known to be weak, and where to look first. OmniPay runs on Stellar Testnet with test XLM only. It has not had an external security audit, and this pack is preparation for one, not a claim that one was passed.

Date of the checks below: 2026-12-17.

## 1. What is in scope

| Part | Where | Notes |
| --- | --- | --- |
| Soroban settlement contract | `contract/src/lib.rs` | Contract `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM`, version 3, tag `contract-v3` |
| Relay server | `server.js`, `Settlement.js`, `Signature.js`, `SignedPayments.js` | Holds the settlement signer, checks the PIN and the signature, then calls the contract |
| Retry queue | `RetryQueue.js`, `RetryProcessor.js` | Stores a payment that failed for a temporary reason and retries it |
| Indexer and reconciliation | `Indexer.js`, `RpcClient.js`, `ReconciliationApi.js` | Compares relay records with contract events |
| SMS channel | `handleIncomingSms` in `server.js` | Plain SMS in, PIN in the message text |

## 2. Contract summary

Functions added or changed through version 3 are `register_key`, `rotate_key`, `revoke_key` and `settle_signed`, next to the plain `settle`. `settle_signed` checks an Ed25519 signature with `ed25519_verify`, keeps a used-nonce record and refuses an expired request. The plain `settle` is refused when the payer has a registered key, so a registered account cannot be paid out without its signature.

Error codes.

| Code | Name | Code | Name |
| --- | --- | --- | --- |
| 1 | invalid-amount | 9 | key-not-registered |
| 2 | already-settled | 10 | signature-required |
| 3 | self-send | 11 | signature-expired |
| 4 | contract-paused | 12 | expiry-too-far |
| 5 | over-cap | 13 | nonce-used |
| 6 | not-admin | 14 | already-migrated |
| 7 | not-initialized | 15 | key-unchanged |
| 8 | already-initialized | | |

A bad signature stops the call with a crypto error that the tests treat as an invalid signature.

## 3. Checks run

### 3.1 Contract tests

`cargo test` in `contract/`: 84 passed, 0 failed. The count is 30 in `test.rs`, 8 in `test_migrate`, 11 in `test_rotate` and 35 in `test_signed`. The negative cases (tampered amount, recipient, nonce, expiry and request id, expired, replayed, wrong key, over-cap, paused, unregistered or revoked key) are listed one by one in [`negative-paths.md`](negative-paths.md).

### 3.2 JavaScript tests

`npm test`: 14 suites, 364 passed, 5 skipped, 369 total. The 5 skipped tests are the live relay tests. They run only with `RUN_LIVE_SMS_TESTS=true`.

### 3.3 cargo clippy

`cargo clippy --all-targets` first reported 10 warnings, all `too_many_arguments` on contract functions. The lint is allowed at the top of `contract/src/lib.rs`, because fewer arguments would change the interface of the contract that is already deployed. After that the run reports no warnings.

### 3.4 cargo audit

Run with the RustSec database of 1659 advisories on 190 crate dependencies.

| Run | Vulnerabilities | Warnings |
| --- | --- | --- |
| First run | 5 | 7 |
| After `cargo update -p serde_json` | 2 | 7 |

The update moved `serde_json` from 1.0.151 to 1.0.157 and cleared three advisories (RUSTSEC-2026-0649, 0650 and 0659). The 84 contract tests still pass after it.

The 2 that remain.

| Advisory | Crate | Reach |
| --- | --- | --- |
| RUSTSEC-2026-0620 | `curve25519-dalek` 4.1.3 (AVX-512 backend) | Comes through `ed25519-dalek` and `soroban-env-host` 22.1.3 |
| RUSTSEC-2026-0387 | `crypto-bigint` 0.5.5 (timing) | Comes through `elliptic-curve`, `k256` and `soroban-env-host` 22.1.3 |

`cargo tree -i <crate> -e normal --target wasm32-unknown-unknown` finds neither crate, so they are not in the normal dependency graph of the wasm contract. They belong to the Soroban host that the test setup runs. The fix needs a newer major version of `soroban-sdk` (the contract uses 22.0.11), and that would be a change to the deployed contract, so it is left for a planned upgrade and not done in Week 4.

The 7 warnings are not vulnerabilities. Three are unmaintained crates (`chrono`, `derivative`, `paste`) and four are yanked versions (`pin-project-lite`, `serde`, `serde_core`, `serde_derive`). They are listed here so a reviewer sees them.

### 3.5 npm audit

| Run | Total | Moderate | High | Critical |
| --- | --- | --- | --- | --- |
| Before `npm audit fix` | 31 | 27 | 2 | 2 |
| After `npm audit fix` | 18 | 18 | 0 | 0 |

The saved outputs are [`npm-audit-week4-before.txt`](npm-audit-week4-before.txt) and [`npm-audit-week4-after.txt`](npm-audit-week4-after.txt). `npm test` gave the same 364 passed and 5 skipped after the fix.

The 18 moderate findings left are in `minimatch` inside Jest, which is test tooling and is not part of the server that runs on Render. Clearing them needs `npm audit fix --force`, which moves `babel-jest` to a new major version. That is a breaking change to the test setup, so it was not applied.

## 4. Behaviour verified on Testnet

- Reconciliation: 141 of 141 checked payments matched on 2026-12-14 and 143 of 143 on a later run. Two orphan chain events were found and explained. They come from the key rotation demo, which called the contract directly without the relay (transactions `971ade82…` in ledger 6186855 and `41aa6416…` in ledger 6186857). See [`reconciliation.md`](reconciliation.md).
- Mismatch detection: a deliberate change of one amount from 55 to 56 was flagged, then restored.
- Retry queue: with two forced failures a payment settled on the third attempt, with one settlement on chain and no duplicate. See [`retry-queue.md`](retry-queue.md).
- Key rotation: `rotate_key` transaction `5c0ccc81c88ecc4898c527522e28630f8532a86829ac03966e13e887c5323ee6`, ledger 6186856, 2026-12-11 02:58:51 UTC.
- The over-cap and paused cases are covered by contract tests only and were not run on Testnet.

## 5. Known limits and open risks

1. **Not externally audited.** Everything here is the team's own checking.
2. **Testnet only.** No real value moves. Keys used in demos are disposable and should be rotated.
3. **SMS PIN is plain text.** The PIN travels in the SMS body, so anyone who can read the SMS can read the PIN. It is not a secure channel and is not described as one. The relay checks it against the stored value.
4. **The relay is trusted on the SMS path.** An SMS payment is settled with the plain `settle` call. The relay checks the signature, the claim, the PIN, the recipient and the balance itself, and the contract does not see the signature on that path. Only `/api/send-signed` and the rotation demo reach `settle_signed`.
5. **SEP-10 is for the web only.** The SMS path does not use it. Used challenges are kept in memory, so they are lost on a restart (a challenge is valid for 5 minutes).
6. **Single settlement signer and one admin account.** Their keys must stay out of logs, screenshots and the repository.
7. **Public RPC history is short.** The public Soroban RPC keeps about 7 days of events, so reconciliation covers that window and not older payments.
8. **Dependency advisories** in section 3.4 and 3.5, with the reasons they were left.

## 6. Where a reviewer should start

1. `contract/src/lib.rs`, the `settle`, `settle_signed`, `register_key` and `rotate_key` functions.
2. `contract/src/test_signed.rs` and `test_rotate.rs`, which show the expected rejections.
3. [`negative-paths.md`](negative-paths.md) for the case by case list.
4. [`sequence-diagrams.md`](sequence-diagrams.md) for the five main flows.
5. `Signature.js` and `executeSend` in `server.js` for what the relay checks before it calls the contract.
6. `RetryProcessor.js` for the checks that keep a retried payment from settling twice.

## 7. How to repeat the checks

```
cd contract
cargo clippy --all-targets
cargo test
cargo audit
cargo tree -i curve25519-dalek -e normal --target wasm32-unknown-unknown
cd ..
npm test
npm audit
```
