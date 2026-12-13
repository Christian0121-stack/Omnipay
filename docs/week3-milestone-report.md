# Sprint 2, Week 3 Milestone Report

Project: OmniPay (Stellar Testnet)
Team: THE MOON PROJECT
Period: Sprint 2, Week 3
Branch: `sprint-2-week-3`

## Summary

Week 3 moved the trust-critical checks from the relay to the contract. The v2 contract was upgraded in place to v3, which stores a public key for each account and verifies on-chain that the account owner signed each payment. SEP-10 is live, and wallet sessions now carry a signed token tied to the wallet address.

## What was delivered

| Planned in the SOW | Result |
|---|---|
| Contract v3: on-chain key registry, `settle_signed` with `ed25519_verify`, nonce storage | Done. `register_key`, `rotate_key`, `revoke_key`, `settle_signed`, `get_key`, `is_nonce_used` and `payload` are live. |
| Upgrade v2 to v3 with `migrate` | Done. Same contract ID, new Wasm hash, v2 records still readable. |
| `Signature.js` v2 payload builder | Done. The JavaScript payload is checked against the contract's own `payload()` output. |
| SEP-10 challenge and response, JWT session binding | Done and live on `omnipay.website`. |

Evidence for each item, with Stellar Expert links, is in [`docs/week3-evidence.md`](week3-evidence.md). The Wasm hashes and upgrade transactions are in `deployments/testnet.json`.

## Acceptance criteria

| Criterion (SOW 5.2) | Status | Evidence |
|---|---|---|
| Contract v3 is reached by an in-place upgrade; `migrate` preserves v2 records | Met | Upgrade transactions, `storage_version` 3, v2 record `week1-test-003` still readable |
| A user registers and rotates a public key on-chain | Met | `register_key` and `rotate_key` transactions |
| `settle_signed` succeeds with a valid signature | Met | Signed settlement transactions |
| `settle_signed` fails on-chain for a tampered payload, an expired timestamp, a reused nonce, a revoked key or an unregistered key | Met | Contract error codes in the demo output and in the contract tests. Rejected calls stop at simulation, so they have no transaction hash. |
| `stellar.toml` over HTTPS and a SEP-10 JWT required by `/api/submit-payment` | Met | `stellar.toml` with `WEB_AUTH_ENDPOINT`; the payment route checks the session while SEP-10 is configured |
| 30 or more contract tests | Met | 84 contract tests, 287 JavaScript tests passed (5 skipped) |

## What we learned

- A signature check on the relay is not enough to protect an account. Moving it into the contract means the relay cannot settle a payment the owner did not sign.
- The signed path is opt-in for each account. An account with a registered key can no longer use plain `settle`, which is blocked with `signature-required`.
- SEP-10 sessions tie a request to a wallet, but the web app needed a sign-in step for both the local key and Freighter.

## Field test

The team visited Brgy. Bangkal, Abucay, Bataan. We gave a demo, explained how SMS payments work and let community members try OmniPay on their own phones. Even where TNT and Smart have mobile signal, SMS delivery to our Android gateway took longer than expected. This supports the Week 4 retry queue.

## Issues found and fixed

- The server stopped at startup when `SEP10_SIGNING_SECRET` was not a valid Stellar secret key. It now logs a warning and disables SEP-10, and payments keep working.
- `/api/submit-payment` was not tied to a login session. It now needs the SEP-10 session while SEP-10 is configured, and the session account must match the sender's registered wallet.
- The contract had no `rotate_key`, which the SOW lists. It was added and the contract was upgraded again.

## Known limits

- Used SEP-10 challenges are kept in memory, so replay protection covers one server instance.
- `/api/send-signed` does not use the SMS PIN. The on-chain signature is the authorization on that route.
- Testnet only. No audit has been done.

## Next (Week 4)

- `getEvents` indexer and reconciliation
- Durable retry queue
- Negative-path testing (tampered, expired, replayed, over-cap, paused, unregistered key)
- `cargo clippy`, `cargo audit` and `npm audit` with fixes
- Documentation, sequence diagrams, Audit-Readiness Pack, public demo video and the final evidence index
