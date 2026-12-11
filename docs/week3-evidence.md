# Sprint 2, Week 3 Evidence

Network: Stellar Testnet (`Test SDF Network ; September 2015`)
Explorer: https://stellar.expert/explorer/testnet

## Deliverables

| Deliverable | Status | Evidence |
|---|---|---|
| Contract v3: on-chain key registry (`register_key`, `rotate_key`, `revoke_key`), `settle_signed` with `ed25519_verify`, nonce storage | Done | Key registration, rotation and signed settlement hashes below |
| In-place upgrade v2 to v3 with `migrate` | Done | Upgrade transactions below, same contract ID |
| `Signature.js` v2 payload builder | Done, covered by tests | The payload matches the contract's `payload()` output (`payload_matches_the_signature_js_vector`) |
| SEP-10 challenge and response with JWT session binding | Done, live | https://omnipay.website/.well-known/stellar.toml and the SEP-10 section below |

## Contract v3 (in-place upgrade)

The contract ID did not change. The v2 contract was upgraded twice: first to v3 with the key registry and `settle_signed`, then again with `rotate_key` added. `version()` returns 3.

| Item | Value |
|---|---|
| Contract ID | `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM` |
| Contract page | https://stellar.expert/explorer/testnet/contract/CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM |
| Native token (SAC) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| `storage_version()` | 3 |
| Source | `contract/src/lib.rs` |

| Step | Wasm hash | Upload | Upgrade | Date (UTC) |
|---|---|---|---|---|
| v2 (before) | `f002a6599adfd944cd983a401ff4a594aa8481d398f508a4e6d79d863178bf6d` | | | 2026-11-23 |
| v3 (key registry, `settle_signed`) | `709f63c11e06d52313d1ea187a92673203cd38609cdd1b54598c8ab44eb53f0c` | [`8736624c…b0a0e`](https://stellar.expert/explorer/testnet/tx/8736624c038e554961cf2fd6b5a3f09ef5a9ece17ae34fafb9025177701b0a0e) | [`0625b28e…2213`](https://stellar.expert/explorer/testnet/tx/0625b28e558d1b7116cb53296e9eb45ba73cd08fb0c86fbcb1435a4bbb2b2213) | 2026-12-07 |
| v3 plus `rotate_key` (current) | `3e36711509886503ed670593e80a2d8943e1d69f0eab0c5b3b1d5c39a69ad6f4` | [`46d29537…cb54d`](https://stellar.expert/explorer/testnet/tx/46d29537c146dd4e2664a6bbae45a863c9c1eab2c498a14be063cdbe078cb54d) | [`66bf798f…dbe71`](https://stellar.expert/explorer/testnet/tx/66bf798f2e0cc4d71c8982c73bedaa2aebb9962272c8ec804425d76d74adbe71) | 2026-12-11 |

Rollback is a second `upgrade` call with the previous Wasm hash. All entries are recorded in `deployments/testnet.json`.

### Existing v2 records survive the upgrade

After the upgrade the contract reads the v2 settlement `week1-test-003`, recorded on 2026-11-23 08:01:02 UTC, with its original fields:

```
stellar contract invoke --id CB6M...TPAM --network testnet -- get --request_id week1-test-003
{"amount":"5000000","from":"GAAR...","recorded_at":1795420862,"to":"GDRK...CC7G","token":"CDLZ...CYSC"}
```

`storage_version` returns `3`. The contract tests `migrate_keeps_settlements_and_configuration`, `migrate_runs_only_once` and `an_upgraded_v2_contract_reads_storage_version_two` cover the same behavior.

## Signed settlement on Testnet (2026-12-07)

The sender registered its key, then settled 1 XLM with a signature that the contract verified with `ed25519_verify`.

| Step | Result | Transaction |
|---|---|---|
| `register_key` | Successful | [`a08aa61a…dd782`](https://stellar.expert/explorer/testnet/tx/a08aa61ac6b56d20e26a4373db1572bea1883a850572eb033b264771cdfdd782) |
| `settle_signed` (1 XLM, nonce 1) | Successful | [`7d5a0b94…568b8`](https://stellar.expert/explorer/testnet/tx/7d5a0b94da1d2289d3ecb97ba1c3e30df1641381f33f90451e85a8857be568b8) |
| Same nonce with a new Request ID | Rejected, `nonce-used` (#13) | no transaction |
| Amount changed after signing | Rejected, `invalid-signature` | no transaction |
| Plain `settle` for an account with a key | Rejected, `signature-required` (#10) | no transaction |

## Key rotation and rejected cases (2026-12-11)

`scripts/key-rotation-demo.js` creates fresh Testnet accounts and runs each case against the live contract.

| # | Case | Expected | Result | Transaction |
|---|---|---|---|---|
| 1 | `rotate_key` before any key is registered | Rejected | `key-not-registered` (#9) | no transaction |
| 2 | `register_key` (old signing key) | Accepted | Successful | [`1434a4e6…baf9`](https://stellar.expert/explorer/testnet/tx/1434a4e68074871fd1d91b84829d253e1539c0978f6f78850825b42cdaefbaf9) |
| 3 | `rotate_key` to the same key | Rejected | `key-unchanged` (#15) | no transaction |
| 4 | `settle_signed` with the old key | Accepted | Successful | [`971ade82…4833`](https://stellar.expert/explorer/testnet/tx/971ade82d39041624a349b1c6682376d8e1a9eb4271df972b00ed5ad43b54833) |
| 5 | `rotate_key` to the new key | Accepted | Successful | [`5c0ccc81…3ee6`](https://stellar.expert/explorer/testnet/tx/5c0ccc81c88ecc4898c527522e28630f8532a86829ac03966e13e887c5323ee6) |
| 6 | `settle_signed` with the old key after rotation | Rejected | `invalid-signature` | no transaction |
| 7 | `settle_signed` with the new key | Accepted | Successful | [`41aa6416…25c2`](https://stellar.expert/explorer/testnet/tx/41aa6416d5d8d32719741f24653356ba1a05465e3d16716639139f8709ed25c2) |
| 8 | `settle_signed` with an expired timestamp | Rejected | `signature-expired` (#11) | no transaction |
| 9 | `settle_signed` for an account without a key | Rejected | `key-not-registered` (#9) | no transaction |
| 10 | `revoke_key`, then `settle_signed` | Revoke accepted, settlement rejected | `key-not-registered` (#9) | [`35391f06…8699`](https://stellar.expert/explorer/testnet/tx/35391f06ceadc32912e4a8ca4b7691c9fe6c50d56a17aa4edc155adaef358699) |

A rejected call stops at the RPC simulation with the contract's own error code, so it has no transaction hash. The demo output and the contract tests are the evidence for those rows. The contract tests also cover a tampered recipient, request ID, nonce and expiry, an expiry too far in the future, and a signature meant for another contract.

## SEP-10

| Item | Value |
|---|---|
| `stellar.toml` | https://omnipay.website/.well-known/stellar.toml, with `WEB_AUTH_ENDPOINT` and `SIGNING_KEY` |
| Endpoint | `GET /auth?account=<G...>` returns a challenge, `POST /auth` returns a session token |
| Session | HS256 JWT, one hour, `sub` is the account, `iss` is `https://omnipay.website/auth` |
| Demo | `node scripts/sep10-demo.js` against the live server |

The demo runs six checks against https://omnipay.website:

| # | Check | Result |
|---|---|---|
| 1 | `stellar.toml` advertises `WEB_AUTH_ENDPOINT` and `SIGNING_KEY` | Present |
| 2 | Request a challenge | Sequence number 0 (never submitted), signed by the server key |
| 3 | Return the challenge signed by the account | Session issued, one hour |
| 4 | Use the same signed challenge again | Rejected, `challenge-already-used` |
| 5 | Challenge signed by a different key | Rejected, `invalid-signature` |
| 6 | Challenge returned without the account signature | Rejected, `invalid-signature` |

Where the session is required:

| Route | Session | Extra check |
|---|---|---|
| `POST /api/wallet/register-key` | Required | Firebase ID token, session account equals the user's wallet |
| `POST /api/send-signed` | Required | Firebase ID token, session account equals the user's wallet, `ed25519` signature checked by the relay and by the contract |
| `POST /api/submit-payment` | Required while SEP-10 is configured | Session account equals the sender's registered wallet |

The session is not required while SEP-10 is not configured, so a missing key never blocks payments. Set `SEP10_REQUIRE_SUBMIT_PAYMENT=false` to turn the check on `/api/submit-payment` off.

## Tests

| Suite | Result |
|---|---|
| Contract (`cargo test`) | 84 tests passed (73 for v3 plus 11 for `rotate_key`) |
| Full `npm test` | 287 passed, 5 skipped (the skipped tests need a running server) |
| SEP-10 module (`Sep10.test.js`) | 43 tests |

## Known limits

- The signed path is opt-in per account. An account with no registered key still uses plain `settle`.
- `/api/send-signed` does not ask for the SMS PIN. The on-chain signature is the authorization on that route.
- Used SEP-10 challenges are remembered in memory, so replay protection covers a single server instance and resets when the service restarts.
- The SEP-10 sign-in through the Freighter extension is checked by hand on Testnet. The automated tests cover the server side and the sign-in helper with a local key.
