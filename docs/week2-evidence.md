# Sprint 2, Week 2 Evidence

Network: Stellar Testnet (`Test SDF Network ; September 2015`)
Explorer: https://stellar.expert/explorer/testnet

## Deliverables

| Deliverable | Status | Evidence |
|---|---|---|
| v2 is the live settlement path | Done | Settlements below, relay default is `v2` |
| Fee-bumped transactions on Testnet | Done | Fee-bumped settlement below |
| stellar.toml online | Done | https://omnipay.website/.well-known/stellar.toml |
| Fee and resource preview with an optional fee cap | Done, covered by tests | Fee preview section below |

## Contract v2

| Item | Value |
|---|---|
| Contract ID | `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM` |
| Wasm hash | `f002a6599adfd944cd983a401ff4a594aa8481d398f508a4e6d79d863178bf6d` |
| Version | 0.2.0 |
| Native token (SAC) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Contract page | https://stellar.expert/explorer/testnet/contract/CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM |

## Atomic settlements through the relay

Each payment is one transaction: the contract records the request ID, then moves the funds. A failed transfer reverts the record.

| Channel | Amount | Stroops | Request ID | Ledger | Processed (UTC) | Transaction |
|---|---|---|---|---|---|---|
| Signed API | 6 XLM | `60000000` | `1cf723b9a50e516850ee10a098203383` | 6002136 | 2026-11-30 10:25:25 | [`45b48098…b3c75`](https://stellar.expert/explorer/testnet/tx/45b48098f847bd528e7a23c9bc85fcd94c6397401c04f5b159f3c1a4f26b3c75) |
| SMS | 77 XLM | `770000000` | `ce69dfe2c328291e18f770fa6bc9eca2` | 6003578 | 2026-11-30 12:25:35 | [`3dc18584…0ff5b`](https://stellar.expert/explorer/testnet/tx/3dc18584b45413922067987d2416e0023939ac478b5e356d19f5bcdf32c0ff5b) |

Each transaction invokes `settle(request_id, from, to, token, amount)` on the v2 contract and shows status Successful.

## Fee-bump sponsorship

| Item | Value |
|---|---|
| Channel | SMS |
| Amount | 69 XLM (`690000000` stroops) |
| Request ID | `a157d0b09c2e394f0aa304ab4de353b0` |
| Ledger | 6003898 |
| Processed (UTC) | 2026-11-30 12:52:15 |
| Fee source (sponsor) | `GBZ5PCCC…XPJH` |
| Fee charged | 0.0325382 XLM, paid by the sponsor |
| Transaction | [`fb2dfd22…109aa`](https://stellar.expert/explorer/testnet/tx/fb2dfd2273284662deb8bac57a0555caf1a152c986cc28e17907a71da67109aa) |

The explorer page shows the sponsor as Fee Source Account and lists the inner transaction. Before sponsorship, the sender paid the fee (0.0316195 XLM on the 6 XLM settlement above).

Fee-bumped settlement from the web app:

| Item | Value |
|---|---|
| Channel | Web app |
| Amount | 99 XLM (`990000000` stroops) |
| Ledger | 6052950 |
| Processed (UTC) | 2026-12-03 08:59:57 |
| Fee source (sponsor) | `GBZ5PC…SQXPJH` |
| Fee charged | 0.0349509 XLM, paid by the sponsor |
| Transaction | [`64fa0cda…d51d1`](https://stellar.expert/explorer/testnet/tx/64fa0cda90ce49decc4f96a51bf17f24a9c852fc82dfe8b9bdd00a60e39d51d1) |

The Stellar TX and the Contract TX are the same hash, because the fee-bump wraps the single `settle` transaction.

## Fee preview

| Item | Detail |
|---|---|
| User endpoint | `POST /api/settlement-preview` simulates a settlement and returns the estimated fee and whether the contract would accept it |
| Admin endpoint | `POST /api/admin/settlement-preview` does the same for any two users and also returns the Soroban resources (CPU instructions, ledger read and write bytes) and the fee-cap check |
| Dashboard | Settlement preview card, and an Estimated fee row on each v2 relay request next to the fee-bump status |
| Fee cap | With `SETTLEMENT_FEE_CAP_STROOPS` set, a settlement whose estimated fee is above the cap is refused with `fee-cap-exceeded` before it is signed or submitted |

The fee and the resources are estimates from the RPC simulation. The fee charged on the network can differ.

## Duplicate protection

| Layer | Test | Result |
|---|---|---|
| Relay | Same SMS sent twice (request `ce69dfe2…eca2`) | Second request rejected with `Duplicate request`, settlements: 1, replay count: 1 |
| Contract | `./05-invoke.sh simulate ce69dfe2c328291e18f770fa6bc9eca2 deployer <to_address> native 10000000` | `Error(Contract, #2)` (AlreadyRecorded), no transaction submitted |

Read a stored record:

```
./05-invoke.sh get ce69dfe2c328291e18f770fa6bc9eca2
```

## stellar.toml

Served at `/.well-known/stellar.toml` with `Access-Control-Allow-Origin: *` and `text/plain`. It contains `VERSION`, `NETWORK_PASSPHRASE`, the sponsor account under `ACCOUNTS`, and the `[DOCUMENTATION]` section.

## TypeScript bindings

Generated from the deployed v2 contract with `scripts/12-bindings.sh` into `bindings/omnipay-settlement`.

## Tests

| Suite | Result |
|---|---|
| Contract (`cargo test`) | 30 tests |
| Settlement module (`Settlement.test.js`) | 54 tests |
| Full `npm test` | 138 passed, 5 skipped (the skipped tests need a running server) |

## Relay configuration

| Variable | Purpose |
|---|---|
| `SETTLEMENT_MODE` | `v2` (default) uses the single-transaction path, `v1` restores the two-step path |
| `SOROBAN_V2_CONTRACT_ID` | Contract used by `v2` mode, defaults to the contract above |
| `FEE_BUMP_SECRET` | Optional. Secret key of the sponsor account. When unset, the sender pays the network fee |
| `SETTLEMENT_FEE_CAP_STROOPS` | Optional. Maximum estimated fee in stroops for one settlement. Unset means no cap |
