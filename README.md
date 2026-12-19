# OmniPay SMS Relay

OmniPay lets a user send a Stellar Testnet payment by plain SMS, with no internet connection on the sender's phone. An Android phone running the [android-sms-gateway](https://docs.sms-gate.app) app receives the SMS and forwards it to this server through a webhook. The server validates the request, settles the XLM payment and records it in a single Soroban contract call on Stellar Testnet, tracks every step in Firestore for the monitoring dashboard, and texts a confirmation back.

The same Express service also serves the OmniPay web app (PWA) and the admin monitoring dashboard, so the app and the relay always run the same version.

```
Phone (no internet) --SMS--> Gateway phone (android-sms-gateway)
     --HTTP webhook--> OmniPay server (Render) --> Firestore (lookup + record)
     --> Stellar Testnet payment + Soroban settle() --> Firestore (update)
     --HTTP (Basic Auth)--> Gateway phone --SMS--> Sender and recipient (confirmation)
                                   Firestore --live stream--> Monitoring dashboard
```

## Onchain activity (Stellar Testnet)

| Contract | Status | Role | Stellar Expert |
|---|---|---|---|
| v1 `CCR4IAHHPOKX6SEM2ED5N5AKIO4QRBEJ7AA5UH4LZYBUTRAIH7XTD6TH` | **Deprecated, no longer in use** | Earlier two-step relay contract, kept for reference only | [View activity](https://stellar.expert/explorer/testnet/contract/CCR4IAHHPOKX6SEM2ED5N5AKIO4QRBEJ7AA5UH4LZYBUTRAIH7XTD6TH) |
| v3 `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM` (in-place upgrade of v2, same contract ID) | **Active** | Live relay and app. Default settlement path since Sprint 2, Week 2. Key registry and signed settlement since Sprint 2, Week 3 | [View activity](https://stellar.expert/explorer/testnet/contract/CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM) |

Network: Testnet. Test XLM only, no real money.

## Project links

| | |
|---|---|
| GitHub repository (Sprint 2, Week 3 branch) | https://github.com/Christian0121-stack/Omnipay/tree/sprint-2-week-3 |
| Render (web hosting / backend server) | https://omnipay-m6hl.onrender.com |
| Render monitoring dashboard | https://omnipay-m6hl.onrender.com/admin |
| GoDaddy (domain name) | https://omnipay.website/ |
| Custom domain monitoring dashboard | https://omnipay.website/admin |
| Health check | https://omnipay.website/health |
| Soroban contract v3 (in-place upgrade of v2, Testnet, active) | [`CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM`](https://stellar.expert/explorer/testnet/contract/CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM) |
| Soroban contract v1 (Testnet, deprecated, no longer in use) | [`CCR4IAHHPOKX6SEM2ED5N5AKIO4QRBEJ7AA5UH4LZYBUTRAIH7XTD6TH`](https://stellar.expert/explorer/testnet/contract/CCR4IAHHPOKX6SEM2ED5N5AKIO4QRBEJ7AA5UH4LZYBUTRAIH7XTD6TH) |
| Week 1 evidence | [`docs/week1-evidence.md`](docs/week1-evidence.md) |
| Week 2 evidence | [`docs/week2-evidence.md`](docs/week2-evidence.md) |
| Week 3 evidence | [`docs/week3-evidence.md`](docs/week3-evidence.md) |
| Week 3 milestone report | [`docs/week3-milestone-report.md`](docs/week3-milestone-report.md) |
| GitHub repository (Sprint 2, Week 4 branch) | https://github.com/Christian0121-stack/Omnipay/tree/sprint-2-week-4 |
| Reconciliation | [`docs/reconciliation.md`](docs/reconciliation.md) |
| Retry queue | [`docs/retry-queue.md`](docs/retry-queue.md) |
| Negative-path tests | [`docs/negative-paths.md`](docs/negative-paths.md) |
| Sequence diagrams | [`docs/sequence-diagrams.md`](docs/sequence-diagrams.md) |
| Architecture | [`docs/architecture.md`](docs/architecture.md) |
| Audit-Readiness Pack | [`docs/audit-readiness.md`](docs/audit-readiness.md) |
| Week 4 evidence index | [`docs/week4-evidence.md`](docs/week4-evidence.md) |
| Week 4 public demo | https://drive.google.com/file/d/1M5ISP6j-owfi2LNVMnorkmBJMfsM2VKF/view?usp=sharing |
| Stellar TOML (SEP-1) | https://omnipay.website/.well-known/stellar.toml |
| TypeScript bindings for contract v2 | [`bindings/omnipay-settlement`](bindings/omnipay-settlement) |
| SMS gateway number (send test SMS here) | `09612490625` (+63 961 249 0625) |

The admin dashboard is a public page, but all of its data endpoints require the admin key. The key is given to reviewers separately and is never stored in this repository.

For the complete endpoint reference see [API_DOCUMENTATION.md](API_DOCUMENTATION.md).

## User guide (step by step)

Four one-page guides walk a new user through the app. Follow them in this order.

> **Important: add contacts before you go offline.** With no internet the app cannot search for other OmniPay users. Offline, the recipient search shows only the people you already saved under **Settings, Contacts**, so those are the recipients you can pick for **SMS Pay**. Adding a contact needs internet, so save everyone you plan to pay while you are online. You can still type an exact username or mobile number by hand, but it cannot be checked offline, and a typo is rejected by the relay (`recipient-not-found`).

### 1. Register

![Register: create your OmniPay account](docs/images/01-register.png)

### 2. Add contacts (do this while online)

![Add contacts for offline use](docs/images/02-add-contacts-offline.png)

### 3. Send a payment online

![Send payment online](docs/images/03-send-payment-online.png)

### 4. Send a payment by SMS (no internet)

![Send payment by SMS without internet](docs/images/04-send-payment-sms-offline.png)

## Part of

Instawards SOW: OmniPay v2 (THE MOON PROJECT, Christian Mendigoria and Marielle Lingad), 30-day sprint.

**Sprint 2, Week 1 deliverable:** settlement contract v2 deployed on Stellar Testnet with the first atomic XLM settlements, and the Stellar CLI scripts with a deployment manifest.

**Sprint 2, Week 2 deliverable (this branch):** the relay and the web app settle through contract v2 in a single transaction, with fee-bump sponsorship, generated TypeScript bindings and a published `stellar.toml`.

Contract v1 remains available with `SETTLEMENT_MODE=v1`. See [Settlement contract v2](#settlement-contract-v2-sprint-2).

See [Status](#status) for what is done and what is still open.

## What Sprint 2, Week 1 adds

- **Settlement contract v2:** a new contract that moves the XLM through the Stellar Asset Contract and records the settlement in the same transaction. If either part fails, the whole transaction reverts, so a payment can no longer exist without its record.
- **Controls:** one-time `initialize`, an admin, pause and unpause, a per-payment cap, admin transfer and an in-place `upgrade`, with events for each action.
- **Tests:** 23 contract tests covering the token transfer, atomic revert, duplicates, pause, cap, admin rules, upgrade and emitted events.
- **Stellar CLI scripts:** repeatable scripts in `scripts/` to check the setup, build, deploy and verify a contract, and a deployment manifest in `deployments/testnet.json`.
- **Evidence:** v2 deployed on Testnet, initialized, and three atomic XLM settlements and a rejected replay, all listed in [`docs/week1-evidence.md`](docs/week1-evidence.md).

## What Sprint 2, Week 2 adds

- **Single-transaction relay path:** the relay calls `settle` on contract v2, which moves the XLM and records the Request ID in one transaction. `SETTLEMENT_MODE=v2` is the default, and `SETTLEMENT_MODE=v1` restores the earlier two-step path.
- **Fee-bump sponsorship:** with `FEE_BUMP_SECRET` set, each v2 settlement is wrapped in a fee-bump transaction and the sponsor account pays the network fee instead of the sender. If the sponsored submission is rejected, the relay submits the plain transaction.
- **Settlement preview:** `POST /api/settlement-preview` simulates a settlement and returns the estimated fee and whether the contract would accept it, without submitting anything. The send form in the web app shows the result as a "Settlement check" row before the user sends. The admin dashboard has a **Settlement preview** tool (`POST /api/admin/settlement-preview`) that also reports the Soroban resources (CPU instructions and ledger read and write bytes) and checks the estimate against an optional fee cap.
- **Fee visibility on the dashboard:** every v2 request shows whether it was fee-bumped, which account sponsored it, and the estimated network fee from the simulation.
- **Optional fee cap:** with `SETTLEMENT_FEE_CAP_STROOPS` set, a settlement whose simulated fee is above the cap is refused before it is signed or submitted (`fee-cap-exceeded`). It is off by default.
- **TypeScript bindings:** generated from the deployed v2 contract by `scripts/12-bindings.sh` into `bindings/omnipay-settlement`.
- **`stellar.toml`:** served at `/.well-known/stellar.toml` with CORS enabled.
- **Tests:** 30 contract tests and 54 tests for the settlement module.
- **Evidence:** v2 settlements through the web app and by SMS, a fee-bumped settlement and a rejected duplicate, listed in [`docs/week2-evidence.md`](docs/week2-evidence.md).

## What Sprint 2, Week 3 adds

- **Settlement contract v3:** the v2 contract was upgraded in place (same contract ID) with `migrate`. It now keeps a public key for each account (`register_key`, `rotate_key`, `revoke_key`) and `settle_signed` verifies on-chain, with `ed25519_verify`, that the registered key signed the exact payment. The nonce of each signature is stored so a signature works only once.
- **Signed payments:** `POST /api/wallet/register-key` registers the user's wallet key in the contract, and `POST /api/send-signed` sends a payment the user signed. An account with a registered key can no longer use plain `settle`, so the relay cannot settle a payment the owner did not sign.
- **`Signature.js` v2:** builds the same binary payload as the contract. A test compares it with the contract's own `payload()` output.
- **SEP-10 wallet sessions:** `GET /auth` and `POST /auth` issue a short-lived session token after the wallet signs a challenge. The signed payment routes and `POST /api/submit-payment` check the token (see [Wallet sessions (SEP-10)](#wallet-sessions-sep-10)).
- **Tests:** 84 contract tests and 287 passing JavaScript tests.
- **Evidence:** the upgrade transactions, key registration, rotation, signed settlements and the rejected cases are listed in [`docs/week3-evidence.md`](docs/week3-evidence.md). The milestone report is [`docs/week3-milestone-report.md`](docs/week3-milestone-report.md).

## What Sprint 2, Week 4 adds

The Week 4 code is on the `sprint-2-week-4` branch. The live service at `omnipay.website` deploys from that branch, so the Week 4 pages and endpoints are live there. `/reconciliation.html` and `/retry-queue.html` ask for the admin key.

- **Event indexer and reconciliation:** `Indexer.js` reads the contract's events with the Soroban RPC `getEvents` method and compares each settled relay record with the event of the same transaction. On 2026-12-14, 141 of 141 checked payments matched, and 2 orphan events were found. Both come from the key rotation demo, which called the contract without the relay. `/reconciliation.html` shows the latest run and every flagged row. A deliberate mismatch (amount 55 against 56) was flagged and then restored. See [`docs/reconciliation.md`](docs/reconciliation.md).
- **Durable retry queue:** a payment that fails for a temporary reason, such as a busy network or a timeout, is stored in Firestore and retried with a growing delay instead of being dropped. One job per payment, a lease so that two workers never take the same job, a check of every earlier transaction hash before sending again, and the contract's own `already-settled` check keep a payment from being settled twice. The relay record gets the new status `queued`, and the user is told by SMS or by an HTTP `202` answer. A forced-failure demo (two forced failures, settled on the third attempt, no duplicate settlement) and `/retry-queue.html` are described in [`docs/retry-queue.md`](docs/retry-queue.md).
- **Negative-path tests:** the contract's 84 tests cover tampered, expired, replayed, over-cap, paused and unregistered or revoked key requests. [`docs/negative-paths.md`](docs/negative-paths.md) lists the tests for each case and the evidence seen on Testnet. The over-cap and paused cases are covered by tests only and were not run on Testnet.
- **Static checks:** `cargo clippy --all-targets` reports no warnings. The only lint that fired, `too_many_arguments` on the contract functions, is allowed at the top of `contract/src/lib.rs`, because fewer arguments would change the interface of the deployed contract.
- **Tests:** 84 contract tests and 368 passing JavaScript tests. The 5 skipped tests are the live relay tests, which run only when enabled.
- **Documentation:** [`docs/sequence-diagrams.md`](docs/sequence-diagrams.md) draws the main flows.
- **Audit-Readiness Pack and evidence index:** [`docs/audit-readiness.md`](docs/audit-readiness.md) lists the checks run, their results, the advisories left open with reasons, and the known limits. [`docs/week4-evidence.md`](docs/week4-evidence.md) links every Week 4 deliverable to its evidence.

## What Week 3 added (Sprint 1)

- **Deployment:** the relay, web app, PWA files and admin page run as a single Render web service. The domain `omnipay.website` is registered at GoDaddy and points to the web app.
- **Soroban settlement record:** the contract is deployed on Stellar Testnet and the relay calls `settle()` for every settled payment. Each payment leaves two public transactions: the XLM payment and the contract call.
- **Settlement order:** the XLM payment is submitted first and the contract record is written after the payment is confirmed, so a contract record can never exist without a payment.
- **Monitoring dashboard:** `/admin` streams live relay records from Firestore and shows every request, including rejected ones, with a five-stage tracker, rejection reasons, Stellar Explorer links and a replay audit tool.
- **User history:** signed-in users see their own requests in the app History screen through `GET /api/my-transactions` and its live stream.
- **Offline operation:** the web app detects loss of connectivity and switches to SMS Pay. A service worker pre-caches the app shell and CDN libraries.
- **Health check:** `GET /health` reports Firestore, Horizon and Soroban status with latency.

## Requirements

- Node.js 22.18 or newer (required by `firebase-admin`)
- A Firebase project with Firestore enabled and a service account JSON (Firebase Console, Project settings, Service accounts, Generate new private key)
- An Android phone running [android-sms-gateway](https://sms-gate.app) (local server or cloud mode) with SIM and SMS capability
- A funded Stellar Testnet account for each OmniPay user (via [Friendbot](https://friendbot.stellar.org))
- A Stellar Testnet account for the settlement signer, added as a signer on each user account (see `GET /api/settlement-signer`)
- `stellar-sdk` v11 or newer when `SOROBAN_CONTRACT_ID` or `SOROBAN_V2_CONTRACT_ID` is set
- Optional: a funded Stellar Testnet account used as the fee sponsor (`FEE_BUMP_SECRET`)

## Setup

```bash
npm install
cp .env.example .env   # then fill in the values below
npm start              # runs: node server.js
```

The server listens on `PORT` (default `3000`). It serves the web app, the PWA files (`sw.js`, `manifest.webmanifest`) and the admin page from the `public/` folder, plus the OmniPay logo assets from the project root.

On Render the same start command is used (`node server.js`). Set the environment variables in the Render dashboard and provide the Firebase service account JSON as a secret file, then point `FIREBASE_SERVICE_ACCOUNT_PATH` at it.

> **Never commit `.env` or `serviceAccountKey.json`.** Both must be listed in `.gitignore`. They contain the gateway credentials, the webhook signing secret, the settlement signer secret, the admin key and the Firebase Admin private key.

## Environment variables

Set each variable once in `.env` (or in the Render dashboard). The server exits at startup if `FIREBASE_PROJECT_ID` or `STELLAR_HORIZON_URL` is missing, or if the service account file cannot be read.

| Variable | Required | Description |
|---|---|---|
| `PORT` | no | Port to listen on. Default `3000`. |
| `FIREBASE_PROJECT_ID` | **yes** | Your Firebase project ID. |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | yes (file must exist) | Path to the Firebase service account JSON. Default `./serviceAccountKey.json`. |
| `STELLAR_HORIZON_URL` | **yes** | Horizon endpoint, `https://horizon-testnet.stellar.org` for Testnet. |
| `STELLAR_NETWORK_PASSPHRASE` | no | Default is the Testnet passphrase, `Test SDF Network ; September 2015`. |
| `SMS_GATEWAY_USE` | no | `local` or `cloud`. Default `local`. |
| `SMS_GATEWAY_LOCAL_URL` | if `local` | Base URL of the gateway phone's Local Server, for example `http://192.168.1.50:8080`. |
| `SMS_GATEWAY_PUBLIC_URL` | no | Override for the Cloud Server URL. Default `https://api.sms-gate.app/3rdparty/v1`. |
| `SMS_GATEWAY_USERNAME` | yes | Basic-auth username for sending SMS back through the gateway. |
| `SMS_GATEWAY_PASSWORD` | yes | Basic-auth password for the gateway. |
| `SMS_GATEWAY_WEBHOOK_SECRET` | yes | Signing key from the gateway app (Settings, Webhooks). Used to verify the `X-Signature` and `X-Timestamp` headers on inbound webhook calls. **If empty, every webhook call is rejected.** |
| `ADMIN_API_KEY` | for admin endpoints | Secret sent in the `x-admin-key` header to use the monitoring and audit endpoints. If unset they return `503`. |
| `SETTLEMENT_SIGNER_SECRET` | yes | Secret key of the settlement signer. Signs the Stellar payment and the Soroban invocation. If unset, payments cannot be settled. |
| `SOROBAN_RPC_URL` | no | Default `https://soroban-testnet.stellar.org`. |
| `SOROBAN_CONTRACT_ID` | for `SETTLEMENT_MODE=v1` | Contract v1 address (starts with `C`). If empty in v1 mode, payments settle on Horizon only and a startup warning is shown. |
| `SETTLEMENT_MODE` | no | `v2` or `v1`. `v2` (default) settles and records in one transaction through contract v2. `v1` uses the earlier two-step path. |
| `SOROBAN_V2_CONTRACT_ID` | no | Contract v2 address used when `SETTLEMENT_MODE=v2`. Defaults to `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM`. |
| `FEE_BUMP_SECRET` | no | Secret key of the fee sponsor account. When set, v2 settlements are wrapped in a fee-bump transaction paid by this account. When unset, the sender pays the network fee. |
| `SOROBAN_SETTLE_FUNCTION` | no | Contract function used for settlement. Default `settle`. |
| `SETTLEMENT_FEE_CAP_STROOPS` | no | Maximum estimated fee in stroops for one v2 settlement. A settlement above it is refused with `fee-cap-exceeded` before it is signed. Unset or non-numeric means no cap. |
| `SOROBAN_POLL_ATTEMPTS` | no | Confirmation polling attempts. Default `30`. |
| `SOROBAN_POLL_INTERVAL_MS` | no | Delay between polling attempts. Default `1000`. |
| `SOROBAN_SEND_ATTEMPTS` | no | Attempts when submitting the contract call. Default `3`. |
| `SOROBAN_SEND_RETRY_DELAY_MS` | no | Base delay between submit retries. Default `1500`. |
| `REQUIRE_SIGNED_SMS` | no | `true` or `false`. When `true`, unsigned `SEND` SMS commands are rejected (see [Authentication](#authentication)). Default `true`. |
| `SIGNATURE_MAX_SKEW_MS` | no | Allowed timestamp difference for signed requests. Default `300000` (5 minutes). |
| `SEP10_SIGNING_SECRET` | for SEP-10 | Secret key of the server's SEP-10 signing account (starts with `S`). Its public key is published as `SIGNING_KEY` in `stellar.toml`. If it is empty or not a valid secret key, SEP-10 is turned off and the server logs a warning. |
| `SEP10_JWT_SECRET` | for SEP-10 | Random secret (for example 32 random bytes in hex) that signs the session tokens. |
| `SEP10_HOME_DOMAIN` | for SEP-10 | Domain used in the challenge and as the token issuer. Defaults to the host of the app URL, `omnipay.website`. |
| `SEP10_REQUIRE_SUBMIT_PAYMENT` | no | `true` (default) or `false`. When `true` and SEP-10 is configured, `POST /api/submit-payment` needs a wallet session. Set `false` to turn that check off. |
| `RELAY_RECORD_TTL_DAYS` | no | Days before `relay_requests` and `omnipay_used_nonces` records get an `expiresAt` date. Default `7`. |
| `SMS_DEDUP_WINDOW_MS` | no | Window in which an identical SMS from the same sender is treated as a duplicate gateway delivery. Default `3000`. |
| `SMS_ASSET_LABEL` | no | Asset label used in SMS replies. Default `XLM`. |
| `APP_PAYMENT_SMS` | no | Set to `false` to stop confirmation SMS after payments made through `/api/send`. Default `true`. |
| `RETRY_QUEUE` | no | `on` (default) or `off`. The retry queue works only with `SETTLEMENT_MODE=v2`. |
| `RETRY_MAX_ATTEMPTS` | no | Attempts for one queued payment, including the first. Default `6`. |
| `RETRY_BASE_DELAY_MS` | no | First wait before a retry. It doubles each time, up to 15 minutes. Default `30000`. |
| `RETRY_POLL_MS` | no | How often the worker looks for due jobs. Default `5000`. |
| `FORCE_SETTLE_FAILURES` | no | For testing only. Fails the next N settlement attempts. Ignored when `NODE_ENV=production`. Default `0`. |
| `ALLOWED_ORIGINS` | no | Comma-separated list of allowed CORS origins. |
| `EXPLORER_BASE_URL` | no | Explorer base URL used in `--proof-check` output. Default `https://stellar.expert/explorer/testnet`. |

## SMS command format

Texted to the gateway phone's number, not case-sensitive:

```
SEND <amount> <recipient> <pin>
  e.g. SEND 50 09171234567 1234
  e.g. SEND 50 juan_delacruz 1234

BAL <pin>        (or BALANCE <pin>)
  -> replies with the sender's XLM balance
```

`<recipient>` can be another OmniPay user's registered mobile number or username. `<amount>` must be a positive number with at most 7 decimal places and `<pin>` is 4 to 6 digits.

> In the app, offline recipient search only finds saved contacts. Add the recipient under **Settings, Contacts** while online before you use **SMS Pay** (see the [user guide](#user-guide-step-by-step)).

### Signed (authenticated) variant

```
SEND <amount> <recipient> <pin> SIG <timestamp> <nonce> <requestId> <signature>
```

The signature is an Ed25519 signature (base64, 64 raw bytes) over the string

```
OMNIPAY-v1|senderId|recipientId|amount|timestamp|nonce|requestId
```

produced with the sender's Stellar keypair, where:

- `senderId` is the sender's Firestore `users` document ID (the Firebase Auth UID), not the phone number.
- `recipientId` is the recipient exactly as written in the command.
- `amount` is formatted with 7 decimal places (`50` becomes `50.0000000`).
- `timestamp` is Unix time in milliseconds.
- `nonce` and `requestId` must not contain `|`. `requestId` must match `^[A-Za-z0-9_-]{16,128}$` and `nonce` must match `^[A-Za-z0-9_-]{8,128}$`.

The relay verifies the signature against the sender's registered `walletPublic` before anything else runs. It rejects requests whose timestamp is more than 5 minutes old or ahead, and rejects any `requestId` or `(senderId, nonce)` pair it has already seen (replay protection).

The web app (`script.js`) builds this payload in **Send via SMS, Sign & Prepare SMS**. It generates a 16-byte random `nonce` and `requestId` (hex), signs locally with the wallet key and opens the phone's SMS app with the message addressed to the gateway number `09612490625`. Signing needs no network access and the private key is never sent.

#### Producing a signed request: `sign-sms.js`

The repo includes `sign-sms.js`, a helper that signs a request with the sender's Stellar **Testnet** secret key (read from the `SENDER_SECRET` environment variable, never from an argument) and prints either the SMS line or the `/api/send` body:

```bash
# SMS line
SENDER_SECRET=S... node sign-sms.js \
  --sender-id SENDER_FIRESTORE_USER_ID --recipient juan_delacruz --amount 50 --pin 1234

# Request body for POST /api/send
SENDER_SECRET=S... node sign-sms.js --json \
  --sender-id SENDER_FIRESTORE_USER_ID --recipient juan_delacruz --amount 50 --pin 1234
```

It also prints the signing public key on stderr. That key must equal `users/<sender id>.walletPublic` in Firestore. For negative tests it accepts `--timestamp <ms>`, `--request-id <text>` and `--nonce <text>` overrides.

A signed SMS line can exceed 160 characters (the signature alone is 88), so it is delivered as a multi-part SMS.

## Authentication

- **`POST /api/send`** always requires the full authenticated payload (`senderId`, `recipientId`, `amount`, `timestamp`, `nonce`, `requestId`, `signature`, `pin`), regardless of `REQUIRE_SIGNED_SMS`.
- **Plain-text SMS `SEND`** is authenticated by PIN only when `REQUIRE_SIGNED_SMS=false`. With the default `true`, the signed suffix is mandatory and unsigned SMS is rejected. The server prints its enforcement mode on startup.
- **PIN verification:** the PIN is checked against the PBKDF2-SHA256 hash on the user record (`smsPinHash`, `smsPinSalt`) with a constant-time comparison. A valid signature does not replace the PIN. Both are required.
- **Settlement signing:** the Stellar payment and the Soroban invocation are signed by the settlement signer (`SETTLEMENT_SIGNER_SECRET`), which must be an enabled signer on the sender's Stellar account. The user's wallet secret is never decrypted by the server.
- **Inbound webhooks** are authenticated with the gateway's `X-Signature` header (hex HMAC-SHA256 of the raw request body followed by the `X-Timestamp` value), keyed with `SMS_GATEWAY_WEBHOOK_SECRET`.
- **PIN brute-force protection:** 5 wrong PINs lock the sender out for 15 minutes (SMS and `/api/send`). Inbound SMS is limited to 10 messages per minute per sender, and `/api/send` and `/api/submit-payment` to 20 requests per minute.
- **Admin endpoints** require the `x-admin-key` header (`ADMIN_API_KEY`), compared in constant time.
- **User endpoints** (`/api/my-transactions*`, `/api/search-recipients`, `/api/contacts`, and others) require a Firebase ID token in the `Authorization: Bearer` header.

### Wallet sessions (SEP-10)

Three things identify a request, and each answers a different question.

| Layer | Question it answers | Used by |
|---|---|---|
| Firebase login (ID token) | Which OmniPay user is this? | `/api/wallet/register-key`, `/api/send-signed`, and the other user endpoints |
| SEP-10 session token | Does the caller control the wallet key of that user right now? | `/api/wallet/register-key`, `/api/send-signed`, `/api/submit-payment` |
| Signature and PIN | Did the owner approve this exact payment? | SMS `SEND` and `/api/send` need the signature and the PIN. `/api/send-signed` needs the signature only. |

How a wallet session is created:

1. The app calls `GET /auth?account=<wallet address>` and receives a challenge, a Stellar transaction with sequence number 0 that is never submitted.
2. The wallet signs the challenge with its key. The local key signs it in the browser, and Freighter signs it for a Freighter wallet.
3. The app sends the signed challenge to `POST /auth`. The server checks its own signature, the time bounds and the account signature, and accepts each challenge once. It returns a token that lasts one hour.
4. The app sends the token in the `x-wallet-session` header. The server accepts it only when its account equals the `walletPublic` stored for the signed-in user (or for the sender on `/api/submit-payment`).

The PIN is not replaced. SMS and `/api/send` still check the PIN and the signature as before, with no session. The session adds a check on the wallet routes, and the Firebase login still decides who the user is. `/api/send-signed` does not ask for the PIN, because the signature is checked again by the contract; a PIN on that route would be a later addition.

If SEP-10 is not configured, `/auth` and the signed routes answer `503`, and `/api/submit-payment` keeps working without a session.

## API reference (summary)

Full request and response details, error codes and examples are in [API_DOCUMENTATION.md](API_DOCUMENTATION.md).

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/health` | Public | Firestore, Horizon and Soroban status with latency. `200` when all pass, `503` otherwise. |
| `GET` | `/api/settlement-signer` | Public | Settlement signer public key and network passphrase. |
| `GET` | `/.well-known/stellar.toml` | Public | SEP-1 stellar.toml (plain text, CORS enabled). |
| `GET` | `/admin` | Public page | Monitoring dashboard. Its data calls need the admin key. |
| `POST` | `/webhook/sms-received` | Gateway HMAC | Inbound SMS from the Android gateway. |
| `POST` | `/api/send` | Signature + PIN | Signed API payment. Returns `txHash` and `sorobanTxHash` (the same hash in v2 mode). The web app's send flow uses this endpoint. |
| `POST` | `/api/submit-payment` | Signed XDR + wallet session | Relays a payment the client already signed as a Stellar transaction (used by the Freighter path of the web app). Needs a SEP-10 session while SEP-10 is configured. |
| `GET` | `/auth` | Public | SEP-10 challenge for `?account=<wallet address>`. |
| `POST` | `/auth` | Signed challenge | Returns a one-hour wallet session token for a challenge signed by the account. |
| `POST` | `/api/wallet/register-key` | Firebase token + wallet session | Registers the user's wallet key in contract v3. |
| `POST` | `/api/send-signed` | Firebase token + wallet session + signature | Sends a payment with `settle_signed`. The contract verifies the signature. |
| `POST` | `/dev/simulate-sms` | Localhost only | Simulates an inbound SMS without a gateway. |
| `GET` | `/api/relay-transactions` | `x-admin-key` | Latest relay records (`?status=`, `?limit=` up to 200). |
| `GET` | `/api/relay-transactions/stream` | `x-admin-key` | Live relay records (server-sent events from a Firestore listener, max 5 streams). |
| `GET` | `/api/relay-transactions/:id` | `x-admin-key` | One relay record with full status history. |
| `GET` | `/api/replay-audit/:requestId` | `x-admin-key` | Status, settlements (0 or 1), replay count and original transaction hash for a Request ID. |
| `POST` | `/api/reconcile-balance/:userId` | `x-admin-key` | Overwrites the user's Firestore `xlmBalance` with the live Stellar balance. |
| `GET` | `/api/my-transactions` | Firebase token | The signed-in user's own relay records (latest 200). |
| `GET` | `/api/my-transactions/stream` | Firebase token | Live stream of the user's records (max 3 per user). |
| `POST` | `/api/settlement-preview` | Firebase token | Simulates a settlement and returns the estimated fee and the expected outcome. Needs `SETTLEMENT_MODE=v2`. |
| `POST` | `/api/admin/settlement-preview` | `x-admin-key` | Same simulation for any two users, with the Soroban resources and the fee-cap check. Used by the dashboard. |

`/api/send` example. The `timestamp`, `nonce`, `requestId` and `signature` values are placeholders. Generate real ones with `sign-sms.js --json` (a real timestamp must be within 5 minutes of the server clock).

```bash
curl -X POST https://omnipay-m6hl.onrender.com/api/send \
  -H "Content-Type: application/json" \
  -d '{
    "senderId": "SENDER_FIRESTORE_USER_ID",
    "recipientId": "juan_delacruz",
    "amount": 50,
    "timestamp": 1790000000000,
    "nonce": "a1b2c3d4e5f60718",
    "requestId": "0123456789abcdef0123456789abcdef",
    "signature": "<base64 signature>",
    "pin": "1234"
  }'
```

### Registering the webhook with the gateway

**Cloud Server:**
```bash
curl -X POST -u "$SMS_GATEWAY_USERNAME:$SMS_GATEWAY_PASSWORD" \
  -H "Content-Type: application/json" \
  -d '{"id":"omnipay-sms","url":"https://omnipay-m6hl.onrender.com/webhook/sms-received","event":"sms:received","device_id":"YOUR_CLOUD_DEVICE_ID"}' \
  https://api.sms-gate.app/3rdparty/v1/webhooks
```

**Local Server:**
```bash
curl -X POST -u "$SMS_GATEWAY_USERNAME:$SMS_GATEWAY_PASSWORD" \
  -H "Content-Type: application/json" \
  -d '{"id":"omnipay-sms","url":"https://omnipay-m6hl.onrender.com/webhook/sms-received","event":"sms:received"}' \
  http://YOUR_GATEWAY_LOCAL_IP:8080/webhooks
```

The webhook URL must be an HTTPS address reachable by the gateway.

## Settlement contract v2 (Sprint 2)

| | |
|---|---|
| Status | **Active.** This is the contract used by the live relay and web app. |
| Network | Stellar Testnet |
| Contract ID | `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM` |
| Explorer | [View on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM) |
| Wasm hash | `f002a6599adfd944cd983a401ff4a594aa8481d398f508a4e6d79d863178bf6d` |
| Version | 0.2.0 (`version()` returns the contract version) |
| Source | [`contract/src/lib.rs`](contract/src/lib.rs) |
| Tests | [`contract/src/test.rs`](contract/src/test.rs) (30 tests) |
| Deployment manifest | [`deployments/testnet.json`](deployments/testnet.json) |
| TypeScript bindings | [`bindings/omnipay-settlement`](bindings/omnipay-settlement) |

v2 settles and records in one transaction. `settle` calls the token contract (the native XLM Stellar Asset Contract on Testnet) to transfer from the payer to the recipient, then stores the record. The two steps succeed or fail together.

| Function | Who can call | Purpose |
|---|---|---|
| `initialize(admin)` | Once | Sets the admin. A second call fails with `AlreadyInitialized`. |
| `settle(request_id, from, to, token, amount)` | Payer (authorizes) | Transfers `amount` of `token` from `from` to `to` and records the settlement under `request_id`. Emits `settled`. |
| `pause(caller)` / `unpause(caller)` | Admin | Stops or resumes `settle`. |
| `set_cap(caller, cap)` | Admin | Maximum amount per settlement. `0` means no cap. |
| `set_admin(caller, new_admin)` | Admin | Transfers the admin role. |
| `upgrade(caller, new_wasm_hash)` | Admin | Replaces the contract code in place. |
| `get(request_id)` / `is_settled(request_id)` | Anyone | Reads a stored settlement. |
| `config()` / `version()` | Anyone | Reads the admin, pause state and cap, or the contract version. |

| Error | Code | Meaning |
|---|---|---|
| `InvalidAmount` | 1 | Amount is zero or negative. |
| `AlreadyRecorded` | 2 | The `request_id` is already stored. |
| `SameParty` | 3 | Payer and recipient are the same account. |
| `Paused` | 4 | The contract is paused. |
| `OverCap` | 5 | Amount is above the cap. |
| `NotAdmin` | 6 | The caller is not the admin. |
| `NotInitialized` | 7 | `initialize` has not been called. |
| `AlreadyInitialized` | 8 | `initialize` was already called. |

Events: `init`, `paused`, `unpaused`, `cap_set`, `admin_set`, `upgraded` and `settled` (with the request ID, token and amount).

**Verified on Testnet:** the contract was initialized and three settlements (`week1-test-001`, `week1-test-002`, `week1-test-003`) moved XLM from one account to another through the native token contract. A repeated Request ID was rejected with `AlreadyRecorded`. All links are in [`docs/week1-evidence.md`](docs/week1-evidence.md).

**Verified through the relay (Week 2):** a payment from the web app and a payment by SMS were each settled by one `settle` transaction on v2, and a fee-bumped settlement was paid for by the sponsor account. A repeated Request ID was rejected by the relay and by the contract (`Error(Contract, #2)`). All hashes are in [`docs/week2-evidence.md`](docs/week2-evidence.md).

**Current status:** the live relay and the web app settle through contract v2 by default. Contract v1 below is used only when `SETTLEMENT_MODE=v1`.

### Stellar CLI scripts

Run the scripts from inside the `scripts/` folder. They use the Stellar CLI and read their settings from `scripts/env.sh`.

| Script | Purpose |
|---|---|
| `env.sh` | Shared settings: network, source identity, contract folder, manifest path. |
| `00-check.sh` | Checks the Stellar CLI, the wasm target and the source account. |
| `01-build.sh` | Builds the contract to wasm. |
| `02-deploy.sh` | Uploads and deploys the wasm, then records the result in the manifest. |
| `03-manifest.sh` | Adds or updates an entry in `deployments/testnet.json`. |
| `04-verify-existing.sh` | Checks that the contracts listed in the manifest exist on Testnet. |
| `05-invoke.sh` | Invokes `get`, `simulate` or `settle` on contract v2. `simulate` runs the call without submitting a transaction. |
| `00-preflight.sh` | Runs the preflight checks before a build or deploy. |
| `11-links.sh` | Prints Stellar Expert links for the contracts and transactions in the manifest. |
| `12-bindings.sh` | Generates the TypeScript bindings for contract v2 into `bindings/omnipay-settlement`. |

```bash
cd scripts
./00-check.sh
./01-build.sh && ./02-deploy.sh
```

Use `&&` between the build and the deploy so a failed build never reaches the deploy step.

## Settlement contract v3 (Sprint 2, Week 3)

| | |
|---|---|
| Status | **Active.** The v2 contract was upgraded in place, so the contract ID is unchanged. |
| Network | Stellar Testnet |
| Contract ID | `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM` |
| Wasm hash | `3e36711509886503ed670593e80a2d8943e1d69f0eab0c5b3b1d5c39a69ad6f4` |
| Version | `version()` returns 3, `storage_version()` returns 3 |
| Source | [`contract/src/lib.rs`](contract/src/lib.rs) |
| Tests | [`contract/src/`](contract/src) (84 tests) |
| Evidence | [`docs/week3-evidence.md`](docs/week3-evidence.md) |

Functions added in v3. The v2 functions are unchanged.

| Function | Who can call | Purpose |
|---|---|---|
| `register_key(account, public_key)` | The account | Stores the ed25519 key whose signatures `settle_signed` accepts for the account. |
| `rotate_key(account, new_public_key)` | The account | Replaces the stored key. Needs an existing key, and the new key must differ. Emits `key_rot`. |
| `revoke_key(account)` | The account | Removes the key. The account goes back to plain `settle`. |
| `settle_signed(request_id, from, to, token, amount, nonce, expires_at, signature)` | The payer (authorizes) | Verifies the signature with `ed25519_verify`, stores the nonce, then settles like `settle`. |
| `settle(...)` | The payer | Now fails with `SignatureRequired` for an account that has a registered key. |
| `get_key(account)` / `is_nonce_used(from, nonce)` / `payload(...)` | Anyone | Reads the key, a nonce flag, or the exact bytes that `settle_signed` verifies. |
| `migrate(caller)` | Admin | Run once after the upgrade. Sets `storage_version` to 3 and keeps all v2 data. |
| `storage_version()` | Anyone | Layout version of the stored data. |

New error codes (1 to 8 are unchanged):

| Error | Code | Meaning |
|---|---|---|
| `KeyNotRegistered` | 9 | The account has no registered key. |
| `SignatureRequired` | 10 | The account has a registered key, so plain `settle` is refused. |
| `SignatureExpired` | 11 | `expires_at` is in the past. |
| `ExpiryTooFar` | 12 | `expires_at` is more than 86,400 seconds ahead. |
| `NonceUsed` | 13 | The nonce was already used for this account. |
| `AlreadyMigrated` | 14 | `migrate` was already run. |
| `KeyUnchanged` | 15 | `rotate_key` was given the key that is already stored. |

A signature that does not match the payload aborts the transaction with a crypto error (`Error(Crypto, ...)`), which the relay reports as `invalid-signature`.

The signed bytes are `OMNIPAY-v2`, the network ID, the contract, the Request ID, `from`, `to`, the token, the amount, the nonce and `expires_at`, in that order. `Signature.js` builds the same bytes, and a test compares them with the output of `payload()`.

Extra events: `key_set`, `key_rot` (old and new key), `key_gone` and `migrated`.

## Soroban settlement contract (v1, deprecated)

> **Deprecated.** Contract v1 is no longer in use. The live relay and web app settle through the active contract v2 above. v1 stays deployed on Testnet and documented here for reference only, and it is reachable only if the relay is deliberately started with `SETTLEMENT_MODE=v1`.

| | |
|---|---|
| Status | **Deprecated, no longer in use** |
| Network | Stellar Testnet |
| Contract ID | `CCR4IAHHPOKX6SEM2ED5N5AKIO4QRBEJ7AA5UH4LZYBUTRAIH7XTD6TH` |
| Explorer | [View on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCR4IAHHPOKX6SEM2ED5N5AKIO4QRBEJ7AA5UH4LZYBUTRAIH7XTD6TH) |
| Deployed | 2026-10-05 14:26 UTC |
| Source | Earlier Sprint 1 commits. The `contract/` folder on this branch holds the active v2 source. |

The contract keeps an on-chain record of each settlement, keyed by `request_id`.

| Function | Purpose |
|---|---|
| `settle(request_id, sender, recipient, amount)` | Requires authorization from the sender, stores the settlement and emits a `settled` event. Amount is in stroops (7 decimals). |
| `get(request_id)` | Returns the stored settlement, or nothing if the ID is unknown. |

`settle` rejects an amount of zero or less (`InvalidAmount`), a sender equal to the recipient (`SameParty`) and any `request_id` that is already stored (`AlreadyRecorded`, contract error `#2`). The relay treats `AlreadyRecorded` as "already recorded", logs it and does not create a second record, so a replay can never settle twice and a failed record can be retried safely.

`request_id` is the signed Request ID from the SMS or API request.

### Relay behavior (v1 mode)

| Item | Behavior |
|---|---|
| Order of operations | Validate, submit XLM payment, payment confirmed, write Soroban record, settled. |
| Submit retry | `sendTransaction` is retried up to 3 times on `TRY_AGAIN_LATER` (1.5 s steps). |
| Confirmation | `getTransaction` is polled up to 30 times at 1 s until `SUCCESS`. `FAILED` and timeout are not retried (`soroban-transaction-failed`, `soroban-confirmation-timeout`). |
| Stored on the relay record | `txHash` (XLM payment), `sorobanTxHash` (contract call), `sorobanContractId`, `sorobanRecordStatus`. |

### Settlement order review (v1 mode)

| Case | Result |
|---|---|
| Payment fails | No Soroban record is written. The relay record is `failed`. |
| Payment succeeds, contract call fails | The payment stays valid. The relay record stores `sorobanRecordStatus: failed` and `sorobanRecordError`, and the user event log shows "payment settled; contract record pending". |
| Contract call lands but the response is lost | A retry returns `AlreadyRecorded`, which the relay treats as recorded. |
| Same `request_id` sent twice | The contract rejects it with `AlreadyRecorded`. |

The full review is in [`docs/SETTLEMENT_ORDER_REVIEW.md`](docs/SETTLEMENT_ORDER_REVIEW.md).

### Build, test and deploy the contract

```bash
cd contract
cargo test                  # 30 tests (v2)
stellar contract build
stellar keys generate deployer --network testnet --fund
stellar contract deploy --wasm target/wasm32v1-none/release/omnipay_settlement.wasm \
  --source deployer --network testnet
```

If your Stellar CLI builds for `wasm32-unknown-unknown`, use `target/wasm32-unknown-unknown/release/omnipay_settlement.wasm` instead. Put the returned contract address in `.env` as `SOROBAN_CONTRACT_ID`.

### Verify on-chain

Every settled payment can be opened in the Stellar Explorer:

- XLM payment: `https://stellar.expert/explorer/testnet/tx/<txHash>`
- Contract call: `https://stellar.expert/explorer/testnet/tx/<sorobanTxHash>`

## Transaction lifecycle

Every SMS `SEND` from a recognized or unrecognized number, every `/api/send` call and every `/api/submit-payment` call gets one Firestore document in `omnipay_relay_transactions` that moves through the states below. (`BAL` requests, unrecognized messages and rate-limited senders do not create one.)

```
RECEIVED -> VALIDATION_FAILED (terminal, nothing sent to Stellar)
         -> VALIDATED -> SUBMITTED -> CONFIRMED -> SETTLED
                                    -> FAILED
```

Each document keeps the full `statusHistory` with timestamps and a failure `detail`. When Soroban is enabled the document also stores `sorobanTxHash`, `sorobanContractId` and `sorobanRecordStatus` (`recorded` or `failed`).

In v2 mode the payment and the contract record are one transaction, so `txHash` and `sorobanTxHash` hold the same hash. The document also stores `settlementPath: "v2-atomic"` and `feeBumped`, and `feeSponsor` when a sponsor account paid the fee.

A settlement that fails for a temporary reason moves to `QUEUED` instead of `FAILED`. The retry queue settles it later, and the record then continues to `CONFIRMED` and `SETTLED`. If every attempt fails, the record becomes `FAILED` with the detail `retry-exhausted`.

A `SEND` from a phone number with no linked account is recorded as `validation_failed` with detail `unknown-sender` and shown on the dashboard with a "No linked account" badge. No SMS is sent back to that number.

## Monitoring dashboard

### Admin dashboard (`/admin`)

`admin.html` and `admin.js` form a single-page dashboard for every relay request, including rejected ones from unknown senders. It reads the Firestore relay records through the backend and updates without a page refresh.

| Area | What it does |
|---|---|
| Access | Admin key entry screen. The key is sent as the `x-admin-key` header and kept in `sessionStorage` only. A wrong key returns to the gate with "Invalid admin key". |
| Live sync | `GET /api/relay-transactions/stream`, fed by a Firestore `onSnapshot` listener. The page shows "Live - Firestore". If the stream drops it reconnects and falls back to polling every 5 seconds. |
| KPI cards | Total requests (latest 200), Settled with success rate and total XLM settled, In progress, Rejected, Failed. |
| Outcome breakdown | Stacked bar for Settled, In progress, Rejected and Failed, plus the top four rejection reasons. |
| Filters | Status chips, channel filter (SMS, Signed API, App) and search by sender, phone, recipient, reason or Request ID. |
| Request card | Amount, sender to recipient, status pill, channel badge, five-stage tracker (Received, Validated, Submitted, Confirmed, Settled) and a readable rejection reason. |
| Details view | Relay ID, sender and recipient, phone, signature result, Request ID, nonce, received time, full status timeline, and Explorer links for the Payment TX and Contract TX. |
| Replay audit | Enter a Request ID to see status, channel, settlements (0 or 1), replay count, last replay time and channel, and a link to the original transaction. |

### User view (app History screen)

The **Transaction Monitoring** screen of the web app reads `GET /api/my-transactions` and its `/stream` endpoint. Each payment is a card with its validation state, settlement state, failure reason, Stellar transaction hash and Soroban contract transaction hash, plus the stage chips. Rejected payments show **Validation Failed** and payments that broke after submission show **Failed**.

- **Security:** the browser never holds `ADMIN_API_KEY`. The endpoint requires the user's Firebase sign-in token and returns only that user's own payments, limited to status, status history, amount, recipient, channel, signature result, failure reason and transaction hashes. Signed payloads and phone numbers are not returned.
- Keep `omnipay_relay_transactions` closed to direct client reads in the Firestore rules, so only the server can read it.

## Offline operation and SMS Pay

| Part | Implementation (`script.js`, `sw.js`) |
|---|---|
| Connectivity detection | `navigator.onLine` plus a probe request to Horizon (5 s timeout). Online and offline browser events trigger a new check. The status badge reads "Online - Stellar Testnet" or "Offline - SMS Pay available". |
| Mode switch | Offline: the pay screen shows "Offline Mode - Pay by SMS". Online: "Online Mode - Instant Settlement". A manual offline switch is available for demos. |
| Recipients offline | Searching for users needs internet. Offline, the search lists only saved contacts, so add contacts while online (**Settings, Contacts, Add contact**). A username or mobile number can still be typed by hand, but it cannot be verified offline. |
| Signing on the device | The payload `OMNIPAY-v1\|sender\|recipient\|amount\|timestamp\|nonce\|requestId` is signed locally with the wallet key (Ed25519). |
| Sending | The signed message is handed to the phone's SMS app addressed to `09612490625`. SMS travels over the cellular network, not mobile data or Wi-Fi. |
| Service worker | `sw.js` (cache `omnipay-v2`) pre-caches the app shell and the CDN libraries (Firebase, Stellar SDK, QR libraries, Inter font). Navigation falls back to the cached `index.html` after a 4 s timeout. `/api`, `/webhook`, `/dev`, `/health` and `/admin` are never cached. |
| Reply | After settlement the relay replies to the sender through the gateway: `OmniPay: Sent <amount> XLM to <recipient>. TX: ...`. The recipient also gets a received message. |

## Tests

```bash
npm test                            # offline Jest suites: relay, settlement and signature tests
npm run test:live                   # 5 live relay tests (needs a running server, see below)
node server.js --replay-check       # replay harness, writes replay-evidence.json
node server.js --proof-check        # signed settlement proof with Explorer links, writes proof-evidence.json
cd contract && cargo test           # Soroban contract tests (84, including the v3 tests)
node scripts/run-indexer.js --no-write  # reads the contract events and reconciles them, nothing is saved
```

- **`Signature.test.js` (offline):** payload format (field order, `OMNIPAY-v1` prefix, 7-decimal amount, determinism), valid signatures, tampering of amount, recipient, sender, nonce and request ID, wrong key and flipped signature byte, timestamp window (inside, at the edge, expired, future, non-numeric), and malformed input (missing fields, `|` in a field, non-numeric amount, invalid public key, wrong-length or non-base64 signature).
- **`Sep10.test.js` (offline, 43 tests):** challenge shape, the signed challenge flow, replay, wrong signer, expiry, session token checks, the session gate and the session-to-account match.
- **`SignedPayments.test.js` and `Settlement.signed.test.js` (offline):** `register-key` and `send-signed` with the wallet session, the signature checks, and the `register_key`, `rotate_key`, `revoke_key` and `settle_signed` calls with their error codes.
- **`Settlement.test.js` (offline, 54 tests):** the single `settle` call (argument order and signing), contract error mapping, submit retries, failure and timeout handling, fee-bump wrapping with the sponsor as fee source, the fallback when the sponsored submission is rejected, the settlement preview (estimated fee, Soroban resources, contract rejections), the optional fee cap and the estimated fee returned with each settlement.
- **Live SMS relay tests (5 tests):** enabled with `RUN_LIVE_SMS_TESTS=true` and run against a running server through `/dev/simulate-sms`, so the server must be local. They use a wrong PIN with valid signatures so no funds move. Required variables: `TEST_SENDER_PHONE`, `TEST_SENDER_ID`, `TEST_SENDER_SECRET`, `TEST_RECIPIENT`, `ADMIN_API_KEY` (optional: `TEST_SERVER_URL`, `TEST_WRONG_PIN`). Cases: unsigned `SEND`, tampered signature, expired timestamp, replayed request ID, reused nonce.
- **`--replay-check`:** one original request, three replays and a nonce reuse through the claim logic, with seven checks (original accepted, replays rejected, nonce reuse rejected, single settlement, single transaction hash, balance unchanged, replay attempts recorded). Expect `RESULT: PASS`.
- **`--proof-check`:** requires `TEST_SENDER_ID`, `TEST_SENDER_SECRET`, `TEST_SENDER_PIN` and `TEST_RECIPIENT` (optional: `TEST_RECIPIENT_PUBLIC`, `TEST_AMOUNT`, `TEST_UNAUTHORIZED_ID`, `PROOF_SETTLE_WAIT_MS`). Runs a signed `/api/send` success case, a Soroban idempotency case and no-settlement cases, and prints Testnet Explorer links.
- **`Indexer.test.js` (19), `RpcClient.test.js` (5), `ReconciliationApi.test.js` (3) and `mismatch-demo.test.js` (4):** event decoding, the windowed reads of `getEvents`, every reconciliation status, the admin endpoint and the deliberate mismatch demo.
- **`RetryQueue.test.js` (15), `RetryProcessor.test.js` (26) and `Settlement.hashes.test.js` (5):** one job per payment, the lease with two workers at the same time, the backoff, the check of earlier transaction hashes, the forced failures, and the hashes of the transactions that were sent.

### Local test table (signed requests through `/dev/simulate-sms`)

| Test | How | Expected result |
|---|---|---|
| Valid request | `sign-sms.js` defaults | Accepted, continues to PIN check and settlement |
| Unsigned | Plain `SEND` with `REQUIRE_SIGNED_SMS=true` | `validation_failed`, detail `signature-required` |
| Replay | Send the exact same line twice | 2nd: `validation_failed`, detail `duplicate-request` |
| Reused nonce | New `--request-id`, same `--nonce` | `validation_failed`, detail `nonce-reused` |
| Invalid request ID | `--request-id` shorter than 16 characters | `validation_failed`, detail `invalid-requestid` |
| Expired | `--timestamp` older than 5 minutes | `validation_failed`, detail `bad-signature:timestamp-out-of-window` |
| Tampered | Change the amount in the line after signing | `validation_failed`, detail `bad-signature:signature-mismatch` |
| Wrong key | Sign with a different secret | `validation_failed`, detail `bad-signature:signature-mismatch` |

The end-to-end test cases E1 to E9 against the deployed server are listed in [API_DOCUMENTATION.md](API_DOCUMENTATION.md#12-end-to-end-test-cases).

## How to verify (reviewer, no setup needed)

1. Open the dashboard at https://omnipay-m6hl.onrender.com/admin (or https://omnipay.website/admin) and enter the admin key supplied with the submission.
2. Open any **Settled** request, choose **View details**, and open **Payment TX** and **Contract TX** in the Stellar Explorer.
3. Paste a Request ID in **Replay audit** to see settlements, replay count and the original transaction.
4. Open https://omnipay.website/ to see the web application. The connection badge shows Online or Offline.
5. Open https://omnipay.website/health to see Firestore, Horizon and Soroban status.
6. Open [`docs/week1-evidence.md`](docs/week1-evidence.md) and follow the links to contract v2 and its three settlement transactions on Stellar Expert.
7. Open [`docs/week2-evidence.md`](docs/week2-evidence.md) for the v2 relay settlements, the fee-bumped settlement and the duplicate rejection, and open https://omnipay.website/.well-known/stellar.toml.

**Real SMS test:** first, while online, save the recipient under **Settings, Contacts**. Then, in the app open **Send via SMS**, enter the recipient, amount and SMS PIN, tap **Sign & Prepare SMS**, then send the prepared message to `09612490625`. The relay server and the gateway phone must be online, so coordinate a test window with the builders.

## Firestore collections used

Firestore holds application state only. The Stellar Testnet is the authoritative settlement record.

| Collection | Purpose |
|---|---|
| `users` | User profiles, wallet public keys, PIN hashes, XLM balances, transaction history. |
| `usernames` | Username to UID lookup. |
| `omnipay_relay_transactions` | Monitoring feed, one doc per request with full status history. |
| `omnipay_sms_events` | Inbound-SMS idempotency log (dedupes gateway retries). |
| `relay_requests` | Anti-replay: claimed `requestId`s for signed requests, with `replayCount` and the settlement `txHash`. |
| `omnipay_used_nonces` | Anti-replay: claimed `(senderId, nonce)` pairs for signed requests. |
| `omnipay_events` | Server-side activity and error log (for example wrong-PIN and failed-payment events). |
| `users/{uid}/activity` | Sign-in and security event log. |
| `omnipay_chain_events` | Contract events read by the indexer, one document per event. |
| `omnipay_reconciliation` | Result of comparing each settled relay record with its chain event. |
| `omnipay_reconciliation_runs` | One summary per indexer run. |
| `omnipay_indexer_state` | Where the indexer stopped, so the next run continues from there. |
| `omnipay_reconciliation_demo` | The original value kept by the deliberate mismatch demo. |
| `omnipay_retry_queue` | One job per queued payment, with its attempts, errors and the transaction hashes sent. |

> Set a Firestore TTL policy on the `expiresAt` field of `relay_requests` and `omnipay_used_nonces` (Console, Firestore, Indexes, TTL) so old idempotency records are removed automatically.

## Project layout

```
.
├── server.js              # SMS Relay + backend logic + Soroban/Stellar settlement
├── Signature.js           # Signed payload format and Ed25519 verification
├── Relay.js               # Request ID and nonce claim (replay protection)
├── Settlement.js          # Contract single-transaction settlement, signed settlement, key calls, fee-bump and preview
├── SignedPayments.js      # /api/wallet/register-key and /api/send-signed handlers
├── Sep10.js               # SEP-10 challenge, wallet session token and session checks
├── Indexer.js             # Reads contract events and reconciles them with relay records
├── RpcClient.js           # Direct Soroban RPC client used by the indexer
├── ReconciliationApi.js   # GET /api/admin/reconciliation
├── RetryQueue.js          # Firestore-backed retry queue
├── RetryProcessor.js      # Retry worker, retry rules and forced-failure hook
├── Settlement.test.js     # Settlement module unit tests
├── Signature.test.js      # Signature unit tests and live SMS relay tests
├── babel.config.js        # Babel preset for Jest
├── sign-sms.js            # Helper: builds signed SMS lines and /api/send bodies
├── contract/              # Soroban settlement contract v2 (Rust)
│   ├── Cargo.toml
│   ├── Cargo.lock
│   └── src/
│       ├── lib.rs
│       └── test.rs
├── scripts/               # Stellar CLI scripts (check, build, deploy, manifest, verify, invoke, bindings)
├── deployments/
│   └── testnet.json       # Deployment manifest (contract IDs, wasm hashes, transactions)
├── bindings/
│   └── omnipay-settlement/  # Generated TypeScript bindings for contract v2
├── docs/
│   ├── week1-evidence.md  # Sprint 2, Week 1 evidence
│   ├── week2-evidence.md  # Sprint 2, Week 2 evidence
│   ├── week3-evidence.md  # Sprint 2, Week 3 evidence
│   ├── week3-milestone-report.md  # Sprint 2, Week 3 milestone report
│   ├── reconciliation.md  # Indexer and reconciliation, with results
│   ├── retry-queue.md     # Durable retry queue and the forced-failure demo
│   ├── negative-paths.md  # Negative-path test matrix
│   ├── sequence-diagrams.md  # Sequence diagrams of the main flows
│   ├── SETTLEMENT_ORDER_REVIEW.md
│   └── images/            # User guide pages used in this README
│       ├── 01-register.png
│       ├── 02-add-contacts-offline.png
│       ├── 03-send-payment-online.png
│       └── 04-send-payment-sms-offline.png
├── public/                # Served by server.js
│   ├── index.html         # OmniPay web app
│   ├── script.js          # App logic, Firebase Auth + Firestore client, SMS signing, offline mode
│   ├── styles.css
│   ├── admin.html         # Monitoring dashboard
│   ├── admin.js
│   ├── reconciliation.html  # Reconciliation dashboard (with reconciliation.js)
│   ├── retry-queue.html     # Retry queue dashboard (with retry-queue.js)
│   ├── sw.js              # Service worker (offline support)
│   └── manifest.webmanifest
├── package.json
├── .env.example           # Template for .env (never commit the real .env)
├── README.md
└── API_DOCUMENTATION.md
```

## Status

**Sprint 2, Week 4** - Event indexer and reconciliation, durable retry queue, negative-path tests.

- [x] Event indexer that reads the contract's `getEvents` and reconciles every settled payment
- [x] Reconciliation dashboard with a flagged-rows view, and a deliberate mismatch demo
- [x] Durable Firestore retry queue, with a forced-failure demo that settled on the third attempt and created no duplicate settlement
- [x] Negative-path matrix for tampered, expired, replayed, over-cap, paused and unregistered key requests (84 contract tests)
- [x] `cargo clippy --all-targets` with no warnings
- [x] 368 JavaScript tests passing (5 live tests skipped unless enabled)

**Sprint 2, Week 3** - Contract v3 with a key registry and signed settlement, in-place upgrade, SEP-10 wallet sessions.

- [x] Contract upgraded in place from v2 to v3 (same contract ID), with `migrate` and the v2 records intact
- [x] On-chain key registry: `register_key`, `rotate_key`, `revoke_key`
- [x] `settle_signed` with `ed25519_verify` and nonce storage, and the rejected cases on-chain
- [x] `Signature.js` v2 payload builder that matches the contract's payload
- [x] `POST /api/wallet/register-key` and `POST /api/send-signed`
- [x] SEP-10 challenge and response with a wallet session, live on `omnipay.website`
- [x] Wallet session required on `POST /api/submit-payment` while SEP-10 is configured
- [x] 84 contract tests and 287 JavaScript tests passing
- [x] Evidence recorded in `docs/week3-evidence.md`

**Sprint 2, Week 2** - Relay cutover to the single-transaction path, fee-bump sponsorship, TypeScript bindings and stellar.toml.

- [x] 30 contract tests passing
- [x] Relay and web app settle through contract v2 by default (`SETTLEMENT_MODE=v2`), with v1 available as a fallback
- [x] Fee-bump sponsorship (`FEE_BUMP_SECRET`) and a fee-bumped settlement on Testnet
- [x] `POST /api/settlement-preview` endpoint, shown as a "Settlement check" in the send form
- [x] Settlement preview tool on the admin dashboard with the estimated fee and Soroban resources, and an optional fee cap
- [x] Estimated network fee stored on each v2 relay record and shown on the dashboard next to the fee-bump status
- [x] Generated TypeScript bindings in `bindings/omnipay-settlement`
- [x] `stellar.toml` served at `/.well-known/stellar.toml`
- [x] Evidence recorded in `docs/week2-evidence.md`

**Sprint 2, Week 1** - Settlement contract v2 on Stellar Testnet, first atomic XLM settlements, and Stellar CLI scripts with a deployment manifest.

- [x] Stellar CLI scripts in `scripts/` and deployment manifest in `deployments/testnet.json`
- [x] Settlement contract v2 with token transfer through the Stellar Asset Contract, atomic settle and record, admin controls, pause, cap, events and upgrade
- [x] 23 contract tests passing
- [x] Contract v2 deployed and initialized on Stellar Testnet (`CB6MGNV7...3TPAM`)
- [x] Three atomic XLM settlements verified on Stellar Expert, and a repeated Request ID rejected
- [x] Evidence recorded in `docs/week1-evidence.md`

**Settlement path:** the live relay, web app and dashboard settle through contract v2 by default. Contract v1 is still available with `SETTLEMENT_MODE=v1`, and the v1 notes below describe that earlier path.

**Delivered in Sprint 1, Week 3:**

- [x] OmniPay web app and relay deployed on Render, domain `omnipay.website` from GoDaddy
- [x] Soroban contract v1 on Stellar Testnet (`CCR4IAHH...TD6TH`), `settle()` recorded for each settled payment
- [x] Admin monitoring dashboard at `/admin` with live Firestore stream, KPI cards, filters, status timeline and replay audit
- [x] User History screen backed by `GET /api/my-transactions` and its live stream
- [x] Offline detection, SMS Pay mode and service worker
- [x] `GET /health` with Firestore, Horizon and Soroban checks
- [x] End-to-end test cases E1 to E9 and demo evidence (payment settled with no Wi-Fi and no mobile data)
- [x] Step-by-step user guide (register, add contacts, send online, send by SMS)

**Not included:**

- OmniCard authentication prototype (optional stretch goal). The OmniCard screens in the app are a simulated UI demo only.

## Roadmap before Mainnet

These items are not part of the Sprint 2 SOW and are not built yet. They are listed so the limits above have a clear plan.

**Wallet recovery (before any real funds)**

1. **Recovery code at registration:** a random code the user saves. The wallet key is encrypted with the password and with the recovery code, so a forgotten password can be fixed by entering the code, and the same wallet and balance are kept.
2. **Secret key export** in Settings, behind a warning and a password check.
3. **Set-up prompt for existing accounts** that have no recovery code yet.
4. **Forgot-password flow** with an email reset plus a "use recovery code" option. Without a code or the old password, the user is told clearly that a new wallet will be created and the old balance cannot be moved.

**Later hardening**

5. A Stellar multisig recovery signer with its own threshold.
6. Time-delayed recovery with email and SMS alerts so the owner can stop an unauthorized attempt.
7. Optional passkey or biometric unlock, and social recovery.

The phone number and email only confirm who owns the account. They do not replace the recovery code, because the server never holds the key.

**Other product ideas (not committed):** sending to several recipients in one request, and a display-currency option next to XLM.

## Known limitations

- **Reconciliation runs on demand:** the indexer runs when someone runs `node scripts/run-indexer.js`. The dashboard shows the result of the latest run, not live data.
- **The public RPC keeps about 7 days of events:** payments older than the first indexed event are marked `not_checked` and never counted as matched.
- **The retry queue covers temporary failures only:** a payment that the contract rejects (paused, over the cap, bad signature and similar) is not retried. The queue needs `SETTLEMENT_MODE=v2`.
- **A queued payment does not move balances:** the balances and the history change only when the payment settles.
- **Preview figures are estimates:** the fee and the resources (CPU instructions, ledger read and write bytes) come from the RPC simulation. The fee actually charged can differ slightly. The estimated fee is stored only for payments settled after this feature was deployed.
- **Fee sponsor funds:** the sponsor account holds Testnet XLM and pays the fee of every sponsored settlement. Refill it with Friendbot when it runs low. Without a sponsor, the sender pays the network fee.

- **Two-step settlement (v1 mode):** the XLM payment and the contract record are two separate transactions. If the contract call fails after the payment settled, the record is marked `sorobanRecordStatus: failed` and the dashboard still shows the payment. The contract call is retried up to 3 times within the request. There is no deferred retry after all attempts fail.
- **Server memory:** PIN lockout counters and the SMS rate limit are held in memory and reset when the Render service restarts. Request ID and nonce records stay in Firestore.
- **Signing key:** the wallet signing key is held by the web client. A native Android SMS bridge is not part of this submission. The client hands the signed message to the phone's SMS app.
- **PIN in SMS:** the 4 to 6 digit PIN is still sent with the signature in the SMS body (MVP-stage choice).
- **`/api/submit-payment`:** with SEP-10 configured, the wallet session must match the sender's registered wallet. The route has no Firebase login check yet. The signed XDR is bound to the sender's registered wallet, the recipient and the amount.
- **SEP-10 replay memory:** used challenges are kept in memory, so replay protection covers one server instance and resets when the service restarts.
- **Signed payments are opt-in:** an account that has not registered a key still uses plain `settle`. `/api/send-signed` does not ask for the PIN, because the on-chain signature is the authorization on that route.
- **Admin key:** `ADMIN_API_KEY` is a single shared secret with no per-admin scoping. The reviewer key is rotated after the review.
- **Dashboard window:** the dashboard shows the latest 200 relay records. Use the replay audit to look up older Request IDs.
- **Gateway dependency:** live SMS testing depends on the gateway phone being powered and online.
- **Wallet recovery:** the wallet secret key is encrypted on the device with the account password, and the server never holds it. After a password reset by email, the old key cannot be unlocked. The app can create a new wallet and move the old balance only when the previous password is still known. On Testnet a new wallet is free, so no funds are at risk. A recovery code is planned before Mainnet (see [Roadmap](#roadmap-before-mainnet)).
- **Scope:** Testnet only. Production security hardening, audits, telecom integration and Mainnet deployment are out of scope for this MVP (SOW Section 4.1).