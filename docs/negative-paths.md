# Negative-path tests

This page lists, for each way a payment can be refused, which tests prove it and what was seen on Stellar Testnet. The contract has 84 tests in total (30 in `test.rs`, 8 in `test_migrate.rs`, 11 in `test_rotate.rs`, 35 in `test_signed.rs`). Run them with `cd contract && cargo test`.

How to read the "Seen live" column: "seen" means it happened on Testnet and the evidence is named. "Not run live" means it is covered by tests only.

## Tampered request

The signature covers the request id, sender, recipient, token, amount, nonce and expiry. Changing any of them makes the contract refuse the payment, and nothing moves.

| Layer | Evidence |
|---|---|
| Contract tests | `tampered_amount_is_rejected`, `tampered_recipient_is_rejected`, `tampered_request_id_is_rejected`, `tampered_nonce_is_rejected`, `tampered_expiry_is_rejected`, `payload_changes_when_any_field_changes`, `wrong_key_signature_is_rejected_and_nothing_moves`, `signature_for_another_contract_is_rejected`, `signed_settlement_cannot_use_another_accounts_key` |
| Relay tests | `Signature.test.js`, `Signature.v2.test.js`; `Settlement.signed.test.js` maps the contract's signature failure to `invalid-signature` |
| Seen live | The relay refused 78 requests as `signature-mismatch` (relay data exported on 2026-12-12) |

## Expired request

| Layer | Evidence |
|---|---|
| Contract tests | `expired_signature_is_rejected`, `signature_expires_as_time_passes`, `expiry_too_far_in_the_future_is_rejected`; the limits are tested from both sides with `signature_expiring_exactly_now_is_accepted` and `expiry_at_the_maximum_is_accepted` |
| Relay tests | `Settlement.signed.test.js` maps contract error 11 to `signature-expired` |
| Seen live | The relay refused 53 requests as `timestamp-out-of-window` (2026-12-12 export). In the key rotation demo, the attempt `rot-mxiecewx-0004` was sent with an expired signature and no settlement for it exists on chain |

## Replayed request

| Layer | Evidence |
|---|---|
| Contract tests | `replaying_a_settled_request_is_rejected`, `reusing_a_nonce_with_a_new_request_is_rejected`, `duplicate_request_rejected_without_second_transfer`, `duplicate_request_rejected_after_unpause`, `rotate_keeps_used_nonces_used` |
| Relay tests | `Relay.test.js` (a request id and a nonce can be claimed only once, and the replay is recorded without a new settlement); `Settlement.signed.test.js` maps contract error 13 to `nonce-used` |
| Seen live | The relay refused 62 requests as `duplicate-request` and 2 as `nonce-reused` (2026-12-12 export) |

## Over the cap

| Layer | Evidence |
|---|---|
| Contract tests | `amount_over_cap_rejected`, `amount_equal_to_cap_allowed`, `cap_is_per_settlement_not_cumulative`, `zero_cap_means_no_cap`, `rejected_over_cap_does_not_use_up_request_id`, `settle_signed_respects_the_cap`, `set_cap_requires_admin_and_non_negative` |
| Relay tests | `Settlement.test.js` maps contract error 5 to `over-cap` and refuses before submitting |
| Seen live | Not run live |

## Paused contract

| Layer | Evidence |
|---|---|
| Contract tests | `paused_contract_blocks_settle`, `settle_signed_respects_pause`, `unpause_restores_settle`, `settlement_record_readable_while_paused`, `non_admin_cannot_pause_or_unpause` |
| Relay tests | `Settlement.test.js` maps contract error 4 to `contract-paused` and refuses before submitting |
| Seen live | Not run live |

## Unregistered or revoked key

| Layer | Evidence |
|---|---|
| Contract tests | `settle_signed_without_a_registered_key_is_rejected`, `plain_settle_is_blocked_once_a_key_is_registered`, `revoke_key_returns_the_account_to_plain_settle`, `rotate_without_a_registered_key_fails`, `rotate_after_revoke_fails`, `keys_are_per_account` |
| Relay tests | `Settlement.signed.test.js` maps contract error 9 to `key-not-registered` |
| Seen live | The key rotation demo (2026-12-11) sent six signed requests. Only `-0001` and `-0003` (registered key and new key) settled on chain. For `-0002` (old key after rotation), `-0004` (expired), `-0005` (unregistered account) and `-0006` (revoked key) no settlement exists |

## What is not proven live yet

The over-cap and paused cases are covered by contract and relay tests, but they have not been run against Testnet, because setting a cap or pausing would also stop real payments on the shared contract.
