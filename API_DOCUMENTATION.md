# OmniPay SMS Relay: API Documentation

**Project:** OmniPay (INSTAWAG SOW v2)
**Component:** Node.js SMS Relay + Backend + Soroban / Stellar Testnet integration + Monitoring dashboard
**Milestone:** Sprint 2, Week 2: relay cutover to the single-transaction path on contract v2, fee-bump sponsorship, generated TypeScript bindings and a published `stellar.toml`
**Status:** Deployed on Render. Stellar **Testnet only**. Signed SMS is required by default (`REQUIRE_SIGNED_SMS=true`). The relay settles through contract v2 by default (`SETTLEMENT_MODE=v2`), in a single transaction. Contract v1 remains available with `SETTLEMENT_MODE=v1`. Contract details are in §9 and §9.1.

| | |
|---|---|
| **Base URL (production)** | `https://omnipay-m6hl.onrender.com` (also served at `https://omnipay.website`) |
| **Base URL (local dev)** | `http://localhost:3000` |
| **Admin dashboard** | `GET /admin`: [Render](https://omnipay-m6hl.onrender.com/admin) · [omnipay.website](https://omnipay.website/admin) |
| **Web app** | https://omnipay.website/ |
| **GitHub (Sprint 2, Week 2 branch)** | https://github.com/Christian0121-stack/Omnipay/tree/sprint-2-week-2 |
| **Week 1 evidence** | [docs/week1-evidence.md](docs/week1-evidence.md) |
| **Week 2 evidence** | [docs/week2-evidence.md](docs/week2-evidence.md) |
| **Stellar TOML (SEP-1)** | https://omnipay.website/.well-known/stellar.toml |
| **Hosting (Render)** | https://omnipay-m6hl.onrender.com |
| **Domain (GoDaddy)** | https://omnipay.website/ |
| **User guide (screenshots)** | See [README, User guide](README.md#user-guide-step-by-step) |
| **SMS gateway number** | `09612490625` (+63 961 249 0625) |
| **Soroban contract v2 (Testnet, active, used by the relay)** | `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM`, [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM) |
| **Soroban contract v1 (Testnet, deprecated, no longer in use)** | `CCR4IAHHPOKX6SEM2ED5N5AKIO4QRBEJ7AA5UH4LZYBUTRAIH7XTD6TH`, [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCR4IAHHPOKX6SEM2ED5N5AKIO4QRBEJ7AA5UH4LZYBUTRAIH7XTD6TH) |
| **Network** | Horizon `https://horizon-testnet.stellar.org` · Soroban RPC `https://soroban-testnet.stellar.org` · Passphrase `Test SDF Network ; September 2015` |

---

## Contents

1. [Overview](#1-overview)
2. [Authentication model](#2-authentication-model)
3. [Endpoint index](#3-endpoint-index)
4. [Payment and relay endpoints](#4-payment-and-relay-endpoints)
5. [Monitoring dashboard endpoints (admin)](#5-monitoring-dashboard-endpoints-admin)
6. [User endpoints (Firebase ID token)](#6-user-endpoints-firebase-id-token)
7. [Relay record lifecycle](#7-relay-record-lifecycle)
8. [SMS command reference](#8-sms-command-reference)
9. [Soroban settlement](#9-soroban-settlement) (v1 relay path, [v2 contract](#91-settlement-contract-v2-sprint-2) and [v3 contract](#92-settlement-contract-v3-sprint-2-week-3))
10. [Rate limits and security headers](#10-rate-limits-and-security-headers)
11. [Firestore data model](#11-firestore-data-model)
12. [End-to-end test cases](#12-end-to-end-test-cases)
13. [How to replicate and verify](#13-how-to-replicate-and-verify)
14. [Known limitations](#14-known-limitations)

---

## 1. Overview

The relay is a single Express.js service that also serves the web app, the PWA files and the admin dashboard, so the app and the relay always run the same version. It connects five systems:

1. **Android SMS Gateway**: receives SMS commands from users with no internet access and forwards them to `POST /webhook/sms-received`. Replies are sent back through the gateway.
2. **Node.js SMS Relay (this server)**: verifies the Ed25519 signature, the 5-minute timestamp window, the nonce and the Request ID, and rejects malformed, expired, duplicated or replayed requests *before* any backend or blockchain processing.
3. **OmniPay Backend**: checks business rules (PIN, recipient, self-send, balance) and authorizes settlement.
4. **Stellar Testnet (Horizon)**: executes the XLM payment in v1 mode. In v2 mode the contract moves the XLM itself.
5. **Soroban smart contract (Soroban RPC)**: records each settled payment and its Request ID on-chain and rejects a Request ID it has already recorded (idempotency). Contract v2 also performs the transfer in the same transaction.

**Firestore** holds application state only (users, relay records, replay-protection records) and feeds the monitoring dashboard. It is **not** the settlement source of truth and is not used to authorize or settle payments. The Stellar Testnet is the authoritative settlement record.

### Payment channels

| Channel | Entry point | Checks | Relay record `channel` |
|---|---|---|---|
| **SMS** | `POST /webhook/sms-received` (from the gateway) | Gateway HMAC, Ed25519 signature, timestamp, nonce, Request ID, PIN, balance | `sms` |
| **Signed API** | `POST /api/send` | Same checks as SMS | `api` |
| **Web wallet (Freighter path)** | `POST /api/submit-payment` | A SEP-10 wallet session while SEP-10 is configured; the browser signs the Stellar transaction itself; the server cross-checks the signed XDR against the sender's registered wallet, the recipient and the amount | `web` |
| **Signed wallet payment** | `POST /api/send-signed` | Firebase ID token, SEP-10 wallet session, Ed25519 signature checked by the relay and again by contract v3 | `api` |

The web app's normal send flow (digital signature plus PIN) calls `POST /api/send`, so it shares the Signed API channel and records the Soroban contract entry like an SMS payment. `POST /api/submit-payment` is used for payments the browser has already signed as a Stellar transaction (Freighter).

The SMS and Signed API channels converge on one internal payment executor, so behavior is identical regardless of entry point (balance check, self-send check, XLM payment, Soroban record, Firestore update).

### Offline operation

The web app checks connectivity with `navigator.onLine` and a probe request to Horizon (5 s timeout). When the device is offline the pay screen switches to **Offline Mode · Pay by SMS**: the app signs the `OMNIPAY-v1` payload locally with the wallet key, then hands the signed `SEND ... SIG ...` message to the phone's SMS app addressed to the gateway number. No network access is needed for signing. The service worker (`sw.js`, cache `omnipay-v2`) pre-caches the app shell and CDN libraries; `/api`, `/webhook`, `/dev`, `/health` and `/admin` are never cached.

> **Important: add contacts before you go offline.** With no internet the app cannot search for other OmniPay users. Offline, the recipient search shows only the people you already saved under **Settings, Contacts**, so those are the recipients you can pick for **SMS Pay**. Adding a contact needs internet, so save everyone you plan to pay while you are online. You can still type an exact username or mobile number by hand, but it cannot be checked offline, and a typo is rejected by the relay (`recipient-not-found`).

### Order of operations (relay)

**Contract v2 (default, `SETTLEMENT_MODE=v2`):**

```
validate → settle(request_id, from, to, token, amount) on contract v2 → confirmed → settled
```

One transaction moves the XLM and records the Request ID. If either part fails the whole transaction reverts, so a payment cannot exist without its record. `txHash` and `sorobanTxHash` are the same hash. When `FEE_BUMP_SECRET` is set, the transaction is wrapped in a fee-bump transaction and the sponsor account pays the network fee.

**Contract v1 (`SETTLEMENT_MODE=v1`):**

```
validate → submit XLM payment (Horizon) → confirmed → write Soroban record → settled
```

The XLM payment is submitted **first**; the Soroban record is written **after** the payment succeeds. If the payment fails, nothing is recorded on the contract. If the payment settled but the contract call fails, the payment stands, the relay record keeps its `txHash` and is marked `sorobanRecordStatus: "failed"` (see §9).

In v1 mode each settled payment therefore leaves two public Testnet transactions: the XLM payment (`txHash`) and the contract call (`sorobanTxHash`).

---

## 2. Authentication model

| Layer | Purpose | Applies to |
|---|---|---|
| **PIN** (4–6 digits) | Verified against the PBKDF2-SHA256 hash on the user record, with a constant-time comparison | SMS `SEND` / `BAL`, `POST /api/send` |
| **Digital signature** (Ed25519, the user's Stellar keypair) | Proves the request came from `senderId` and was not altered. The private key stays on the user's device and is never sent. | `POST /api/send` (always), SMS `SEND` (unless `REQUIRE_SIGNED_SMS=false`) |
| **Registered public key** | The relay looks up the sender's `walletPublic` in the user record (key registry) to verify the signature | Signed SMS and `/api/send` |
| **Webhook HMAC** (`X-Signature` / `X-Timestamp`) | Verifies the inbound webhook came from the SMS gateway | `POST /webhook/sms-received` |
| **Settlement signer** (`SETTLEMENT_SIGNER_SECRET`) | Signs the Soroban contract call and the XLM payment. Must be an enabled signer on the sender's Stellar account | Every SMS and `/api/send` settlement |
| **Admin API key** (`X-Admin-Key` header) | Gates the monitoring and audit endpoints | §5 endpoints. If `ADMIN_API_KEY` is not set they answer `503`. Compared in constant time. |
| **Firebase ID token** (`Authorization: Bearer <token>`) | Identifies the signed-in web user | §6 endpoints, `POST /api/wallet/register-key`, `POST /api/send-signed` |
| **SEP-10 wallet session** (`x-wallet-session` header) | Proves the caller controls the wallet key of that user right now. One-hour HS256 token whose `sub` is the wallet address | `POST /api/wallet/register-key`, `POST /api/send-signed`, `POST /api/submit-payment` (while SEP-10 is configured) |
| **On-chain key and signature** (contract v3) | The contract verifies that the registered key signed the exact payment | `POST /api/send-signed` |

**Canonical signed string** (must match byte-for-byte between client and server):

```
OMNIPAY-v1|senderId|recipientId|amount(7dp)|timestamp(ms)|nonce|requestId
```

Signed with the sender's Stellar secret key and verified with the registered `walletPublic`. No field may contain `|`. The signature is base64 and exactly 64 bytes when decoded. A valid signature is not authorization to spend, so the PIN is still required (two-factor by design).

**How the layers work together:** the Firebase token says which OmniPay user is calling. The SEP-10 session says that the caller controls that user's wallet key, and the server accepts it only when its account equals the `walletPublic` stored for the user (for `/api/submit-payment`, the sender's `walletPublic`). The PIN and the signature approve a payment. SMS `SEND` and `POST /api/send` need the signature and the PIN and no session. `POST /api/send-signed` needs the Firebase token, the session and the v2 signature, and does not ask for the PIN, because the contract checks the signature again. If SEP-10 is not configured, `/auth` and the session routes answer `503`, and `/api/submit-payment` works without a session.

**Timestamp window:** within ±5 minutes of server time (`SIGNATURE_MAX_SKEW_MS`, default `300000`).

**Anti-replay:** each `requestId` can be claimed once and each `(senderId, nonce)` pair can be used once. Both are written in one Firestore transaction to `relay_requests` and `omnipay_used_nonces`.
- `requestId` must match `^[A-Za-z0-9_-]{16,128}$`; `nonce` must match `^[A-Za-z0-9_-]{8,128}$`.
- A repeated attempt is rejected, `replayCount` on the original record is incremented, and the original transaction hash is reported without creating a new settlement.
- Claim records carry an `expiresAt` (`RELAY_RECORD_TTL_DAYS`, default 7). Enable a Firestore TTL policy on `expiresAt` for both collections to have them removed automatically.

**Request ID idempotency on-chain:** the same `requestId` is passed to the Soroban contract, which rejects a duplicate with contract error `#2` (`AlreadyRecorded`). The relay treats this as "already recorded" and does not create a second record.

**PIN brute-force guard:** 5 wrong attempts lock the sender (phone or id) for 15 minutes. In memory, so it resets when the server restarts.

---

## 3. Endpoint index

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/health` | Public | Firestore, Horizon and Soroban status with latency |
| GET | `/api/settlement-signer` | Public | Settlement signer public key and network passphrase |
| GET | `/.well-known/stellar.toml` | Public | SEP-1 stellar.toml |
| GET | `/admin` | Public page | Monitoring dashboard (data needs the admin key) |
| POST | `/webhook/sms-received` | Gateway HMAC | Inbound SMS from the Android gateway |
| POST | `/api/send` | Signature + PIN | Signed API payment |
| POST | `/api/submit-payment` | Signed XDR + wallet session | Web wallet payment (needs a SEP-10 session while SEP-10 is configured) |
| GET | `/auth` | Public | SEP-10 challenge |
| POST | `/auth` | Signed challenge | SEP-10 wallet session token |
| POST | `/api/wallet/register-key` | Firebase token + wallet session | Register the wallet key in contract v3 |
| POST | `/api/send-signed` | Firebase token + wallet session + signature | Signed payment settled with `settle_signed` |
| POST | `/dev/simulate-sms` | Localhost only | Simulate an inbound SMS |
| GET | `/api/relay-transactions` | `X-Admin-Key` | Latest relay records |
| GET | `/api/relay-transactions/stream` | `X-Admin-Key` | Live relay records (server-sent events) |
| GET | `/api/relay-transactions/:id` | `X-Admin-Key` | One relay record |
| GET | `/api/replay-audit/:requestId` | `X-Admin-Key` | Replay audit for a Request ID |
| POST | `/api/reconcile-balance/:userId` | `X-Admin-Key` | Re-sync a Firestore balance from the ledger |
| GET | `/api/my-transactions` | Firebase token | The signed-in user's relay records |
| GET | `/api/my-transactions/stream` | Firebase token | Live stream of the user's records |
| GET | `/api/search-recipients` | Firebase token | Find a recipient |
| GET / PUT | `/api/contacts` | Firebase token | Saved contacts |
| GET / POST | `/api/privacy-settings` | Firebase token | Privacy toggles |
| POST | `/api/change-phone` | Firebase token | Change the linked mobile number |
| POST | `/api/activity/login` | Firebase token | Record a sign-in |
| POST | `/api/activity/event` | Firebase token | Record a client event |
| GET | `/api/activity` | Firebase token | Activity feed and devices |
| POST | `/api/settlement-preview` | Firebase token | Simulate a settlement and return the estimated fee |
| POST | `/api/admin/settlement-preview` | `X-Admin-Key` | Simulate a settlement between two users, with resources and fee-cap check |
| GET | `/api/admin/reconciliation` | `X-Admin-Key` | Latest reconciliation run and the rows that need attention |
| GET | `/api/admin/retry-queue` | `X-Admin-Key` | Retry queue counts and jobs |

---

## 4. Payment and relay endpoints

### 4.1 `GET /health`

Dependency check used for monitoring.

**Response `200`** (all dependencies ok):
```json
{
  "ok": true,
  "timestamp": "2026-10-09T16:16:09.593Z",
  "services": {
    "firestore": { "status": "ok", "latencyMs": 336 },
    "horizon":   { "status": "ok", "latencyMs": 255 },
    "soroban":   { "status": "ok", "latencyMs": 137 }
  }
}
```
`services.soroban` is present only when `SOROBAN_CONTRACT_ID` is set. Each check times out after 4 s.

**Response `503`:** same shape with `"ok": false`. A failing service reports `{ "status": "error", "latencyMs": <n>, "message": "<reason>" }`.

---

### 4.2 `GET /api/settlement-signer`

Returns the public key of the settlement signer. The client uses it to check that the signer is enabled on the user's Stellar account.

**Response `200`:**
```json
{ "publicKey": "G...", "networkPassphrase": "Test SDF Network ; September 2015" }
```

**Errors:** `503` `{ "error": "settlement signer not configured" }` when `SETTLEMENT_SIGNER_SECRET` is missing or invalid.

---

### 4.3 `GET /admin`

Serves `admin.html` with `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`. The page itself is public; every data call it makes needs the admin key (§5). See §5 for what the dashboard shows.

---

### 4.4 `POST /webhook/sms-received`

Inbound webhook called by the Android SMS Gateway for every new SMS. This is how `SEND` and `BAL` commands reach the relay.

**Headers (required):**

| Header | Description |
|---|---|
| `X-Signature` | HMAC-SHA256 of `rawBody + timestamp`, hex-encoded, keyed with `SMS_GATEWAY_WEBHOOK_SECRET` |
| `X-Timestamp` | Timestamp used in the HMAC |

**Request body:**
```json
{
  "event": "sms:received",
  "payload": {
    "sender": "+639171234567",
    "message": "SEND 50.0000000 juan_delacruz 1234 SIG 1790000000000 9f2c... 4b7a... MEUCIQ...",
    "id": "provider-message-id"
  }
}
```

| Field | Type | Required | Notes |
|---|---|---|---|
| `event` | string | Yes | Must equal `"sms:received"`; other events are acknowledged and ignored |
| `payload.sender` / `payload.phoneNumber` | string | Yes | 7–15 digits, optional leading `+`. Non-phone senders are ignored |
| `payload.message` | string | Yes | Raw SMS text (`SEND` or `BAL`) |
| `payload.id` / `messageId` / `uuid` / `eventId` / `smsId` | string | No | Used to de-duplicate retried deliveries |

**Response `200`** (acknowledgement, processing continues asynchronously):
```json
{ "received": true }
```
or `{ "ignored": true }` for other events and non-phone senders.

**Errors:**

| Status | Body | Cause |
|---|---|---|
| `401` | `{ "error": "invalid signature" }` | HMAC missing or invalid, or `SMS_GATEWAY_WEBHOOK_SECRET` not configured |
| `400` | `{ "error": "missing sender/message" }` | Payload missing `sender` or `message` |

**Notes**
- The server answers `200` immediately so the gateway is not kept waiting. Outcomes are sent back to the user by SMS, not in this HTTP response.
- Duplicate deliveries (same provider message id, or the same sender + text within `SMS_DEDUP_WINDOW_MS`, default 3000 ms) are ignored.
- Signed SMS signatures are base64 and may be split by the SMS transport; the parser rejoins the parts after `SIG <timestamp> <nonce> <requestId>`.

**Validation order for a `SEND` command**

1. Gateway HMAC check
2. SMS de-duplication and per-sender rate limit (10 per 60 s)
3. Sender lookup by phone number and command parsing
4. Signature-required check (`REQUIRE_SIGNED_SMS`)
5. Registered signing key lookup
6. Ed25519 signature and timestamp-window verification
7. Request ID and nonce claim (replay protection)
8. PIN lockout and PIN check
9. Recipient lookup, self-send check, balance check, settlement signer check
10. XLM payment on Stellar, then the Soroban record

A request rejected at any step is stored in `omnipay_relay_transactions` as `validation_failed` (or `failed`) with a `detail`, and **never reaches the payment or the contract**.

**SMS replies for rejected requests**

| Detail | Reply |
|---|---|
| `signature-required` | `OmniPay: This command must be signed. Update your OmniPay app to the latest version.` |
| `no-registered-signing-key` | `OmniPay: Your account has no registered signing key yet. Log in to the app once.` |
| `bad-signature:<reason>` | `OmniPay: Signature check failed. Payment not sent.` |
| `invalid-requestid` / `invalid-nonce` | `OmniPay: Invalid request. Payment not sent.` |
| `duplicate-request` / `nonce-reused` | `OmniPay: Duplicate request ignored. No additional payment was made.` |
| `claim-error` | `OmniPay: Could not process your request right now. Nothing was deducted. Please try again.` |
| `pin-locked` | `OmniPay: Too many wrong PIN attempts. Try again in a bit, or use the app.` |
| `wallet-not-setup` | `OmniPay: SMS payments are not enabled for your wallet yet. Log in to the app to set it up.` |
| `incorrect-pin` | `OmniPay: Incorrect PIN. Payment not sent.` |
| `recipient-not-found` | `OmniPay: Recipient "<recipient>" not found on OmniPay.` |
| `insufficient-balance` | `OmniPay: Insufficient balance. You have <balance> XLM.` |
| `self-send` | `OmniPay: You can't send money to yourself.` |
| `signer-not-enabled` | `OmniPay: SMS payments are not enabled for your wallet yet. Open the app and prepare an SMS payment once to enable it.` |
| other payment failure | `OmniPay: Payment failed (<detail>). Nothing was deducted.` |

**Replies for `BAL`**

| Case | Reply |
|---|---|
| Correct PIN | `OmniPay: Your balance is <balance> XLM.` |
| Wrong PIN | `OmniPay: Incorrect PIN. Balance not sent.` |
| No PIN record on the account | `OmniPay: Balance PIN is not enabled yet. Log in to the app to set up your wallet.` |
| PIN locked | `OmniPay: Too many wrong PIN attempts. Try again in a bit, or use the app.` |

`BAL` requests do not create a relay record.

**Senders and commands that get no reply**
- A `SEND` from a phone number with no linked account is recorded on the dashboard as `validation_failed` / `unknown-sender` (shown with the "No linked account" badge). No SMS is sent back.
- A malformed `SEND` from a known sender is recorded as `validation_failed` / `malformed-command` and the sender receives the commands help text: `OmniPay commands: "SEND <amount> <username|number> <pin>" or "BAL <pin>" to check your balance.`

---

### 4.5 `POST /api/send`

Signed API channel. Same validation and settlement as SMS, returned as JSON.

**Request body:**
```json
{
  "senderId": "firebaseUid123",
  "recipientId": "juan_delacruz",
  "amount": 50,
  "timestamp": 1790000000000,
  "nonce": "b16f1e0a9c3d4e5f",
  "requestId": "0123456789abcdef0123456789abcdef",
  "signature": "base64-ed25519-signature",
  "pin": "1234"
}
```

| Field | Type | Required | Notes |
|---|---|---|---|
| `senderId` | string | Yes | Sender's Firebase Auth UID |
| `recipientId` | string | Yes | Recipient's UID, username or phone number |
| `amount` | number or string | Yes | Positive, at most 7 decimal places; formatted to 7 decimals for signing and Stellar |
| `timestamp` | number (ms) | Yes | Within ±5 minutes of server time |
| `nonce` | string | Yes | Single-use per `senderId`; 8–128 chars of `A-Z a-z 0-9 _ -` |
| `requestId` | string | Yes | Single-use globally; 16–128 chars of `A-Z a-z 0-9 _ -` |
| `signature` | string (base64) | Yes | Raw Ed25519 signature (64 bytes) over the canonical payload string |
| `pin` | string (4–6 digits) | Yes | Verified against the stored PIN hash |

**Response `200`:**
```json
{
  "ok": true,
  "txHash": "faebe2d33e599fc8fff420c520e454ca70c1810852b361de7374ac68d1a12d2b",
  "sorobanTxHash": "d4e5f6...",
  "newSenderBalance": 4815.2886,
  "relayId": "relayDocId123"
}
```
In v2 mode `sorobanTxHash` equals `txHash`. In v1 mode `sorobanTxHash` is `null` when no contract is configured, when the contract reported the Request ID as already recorded, or when the contract call failed after the payment settled (the payment is still successful, see §9). After a successful payment the sender and recipient each receive a confirmation SMS when a phone number is on file (disable with `APP_PAYMENT_SMS=false`). A failed SMS never affects the payment result.

**Errors**

| Status | `error` | Cause |
|---|---|---|
| `400` | `missing required authenticated-payload fields` | A required field is absent |
| `400` | `invalid amount` (+ `reason`) | Missing, malformed, not finite or not positive |
| `400` | `missing or invalid pin` | `pin` is not 4–6 digits |
| `401` | `unauthorized sender` | No user record for `senderId`, or the user has no registered signing key |
| `401` | `invalid signature` (+ `reason`) | Signature check failed (reason codes below) |
| `400` | `invalid-requestid` / `invalid-nonce` | Format not allowed |
| `409` | `duplicate-request` / `nonce-reused` (+ `previousStatus`, `originalTxHash`, `settlementCreated: false`) | Replay attempt |
| `500` | `claim-error` | Internal error while claiming the Request ID |
| `423` | `too many wrong PIN attempts, try again later` | PIN lockout active (15 min) |
| `400` | `wallet not set up for signed payments — log in to the app once` | Sender has no PIN record |
| `401` | `incorrect pin` | PIN did not match |
| `404` | `recipient not found` | `recipientId` does not resolve to a user with a wallet |
| `422` | `insufficient-balance`, `self-send`, `settlement-not-configured`, `signer-not-enabled`, `stellar-failed` (+ `detail`) | Business-rule or Stellar failure |
| `422` | `duplicate-request`, `contract-paused`, `over-cap`, `transaction-failed`, `confirmation-timeout`, `submit-error`, `settlement-failed` (+ `detail`) | v2 mode: the contract or the submission rejected the settlement |
| `202` | `queued` (+ `ok: false`, `queued: true`, `status: "queued"`, `detail`) | The settlement failed for a temporary reason and was stored in the retry queue (§5.8). It is retried automatically, so the request must not be sent again. The final result appears in `GET /api/my-transactions` |
| `500` | `internal error` | Unhandled exception |

Every error response includes the `relayId` of the record created for the request. `429` `{ "error": "too many requests, please try again later" }` is returned above 20 requests per minute.

**Signature reason codes** (under `reason` when the status is `401 invalid signature`): `missing-signature-or-key`, `missing-sender-or-recipient`, `missing-nonce-or-requestid`, `invalid-field-format`, `invalid-amount`, `invalid-timestamp`, `timestamp-out-of-window`, `invalid-public-key`, `malformed-signature`, `signature-mismatch`.

---

### 4.6 `POST /api/submit-payment`

Used by the web wallet (`script.js`) for payments the browser has already signed as a Stellar transaction, for example with Freighter. The transaction is already signed when it reaches the relay. The app's standard send flow uses `POST /api/send` (§4.5).

**Wallet session:** while SEP-10 is configured, the request must carry the header `x-wallet-session: <token>` from §4.10, and the token's account must equal the sender's registered `walletPublic`. The web app signs in with SEP-10 before it submits. `SEP10_REQUIRE_SUBMIT_PAYMENT=false` turns the check off, and it is also off when SEP-10 is not configured.

**Request body:**
```json
{
  "senderId": "firebaseUid123",
  "recipientId": "juan_delacruz",
  "amount": 50,
  "signedXdr": "base64-encoded-signed-transaction-envelope"
}
```

| Field | Type | Required | Notes |
|---|---|---|---|
| `senderId` | string | Yes | Sender's user id |
| `recipientId` | string | Yes | Recipient's UID, username or phone |
| `amount` | number or string | Yes | Positive, at most 7 decimal places |
| `signedXdr` | string | Yes | Signed transaction envelope, built and signed client-side |

**What the server checks before submitting to Horizon**
- The XDR parses on the configured network passphrase.
- The sender exists and the recipient resolves to a user with a wallet.
- The XDR contains **exactly one operation**, a native-asset `payment`.
- The operation source equals the sender's registered `walletPublic`, the destination equals the recipient's `walletPublic`, and the amount equals `amount`.

The relay record moves `received → validated → submitted → confirmed → settled`. This channel does not call the Soroban contract and does not update Firestore balances.

**Response `200`:**
```json
{ "ok": true, "txHash": "a1b2c3...", "relayId": "relayDocId123" }
```

**Errors**

| Status | Body | Cause |
|---|---|---|
| `401` | `{ "error": "wallet-session-required" }` | No `x-wallet-session` header |
| `401` | `{ "error": "invalid-session" }` or `{ "error": "session-expired" }` | The token is not valid or has expired |
| `403` | `{ "error": "wallet session does not match the sender", "relayId": "..." }` | The session account is not the sender's wallet |
| `400` | `{ "error": "missing required fields" }` | A required field is absent |
| `400` | `{ "error": "invalid amount", "reason": "..." }` | Amount invalid |
| `400` | `{ "error": "malformed transaction", "relayId": "..." }` | `signedXdr` cannot be parsed |
| `404` | `{ "error": "sender not found", "relayId": "..." }` | No user record for `senderId` |
| `404` | `{ "error": "recipient not found", "relayId": "..." }` | Recipient does not resolve |
| `400` | `{ "error": "signed transaction does not match request", "reason": "...", "relayId": "..." }` | Cross-check failed. `reason`: `unexpected-operation-count`, `not-a-payment-operation`, `unexpected-asset`, `sender-mismatch`, `recipient-mismatch`, `amount-mismatch` |
| `502` | `{ "error": "payment submission failed", "detail": "...", "relayId": "..." }` | Horizon rejected the transaction |

Rate limited to 20 requests per minute. This endpoint has no Firebase login check. The wallet session ties the request to the sender's wallet, and the signed XDR must still be sourced from that wallet and cannot be redirected to another recipient or amount.

---

### 4.7 `POST /dev/simulate-sms`

Developer endpoint that runs the SMS pipeline without a real SMS. Used for local testing and the live relay tests.

**Access:** localhost only (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`). Behind Render's proxy it is not reachable from outside.

**Request body:** `{ "sender": "09171234567", "message": "SEND 50.0000000 juan_delacruz 1234 SIG <timestamp> <nonce> <requestId> <signature>" }`

**Response `200`:** `{ "ok": true }`. The outcome is written to Firestore and the logs like a real SMS.

**Errors:** `403` `dev endpoint is localhost-only` · `400` `sender and message required` · `500` `{ "error": "<message>" }`

### 4.8 `POST /api/settlement-preview`

Simulates a settlement for the signed-in user without submitting a transaction. Available when `SETTLEMENT_MODE=v2`. Auth: Firebase ID token in `Authorization: Bearer <token>`. The web app calls it from the send form, after the recipient and amount are entered, and shows the result as a "Settlement check" row. The check is advisory and never blocks sending.

**Request body:**
```json
{ "recipientId": "juan_delacruz", "amount": "50" }
```

| Field | Type | Required | Notes |
|---|---|---|---|
| `recipientId` | string | Yes | Recipient's UID, username, wallet or phone number |
| `amount` | number or string | Yes | Positive, at most 7 decimal places |

**Response `200` when the contract would accept the settlement** (values are an example):
```json
{
  "ok": true,
  "code": null,
  "estimatedFeeStroops": "316295",
  "estimatedFeeXlm": "0.0316295",
  "sponsored": false,
  "resources": { "cpuInstructions": 2345678, "readBytes": 1280, "writeBytes": 416 },
  "feeCapStroops": null,
  "exceedsFeeCap": false
}
```
`sponsored` is `true` when `FEE_BUMP_SECRET` is set, which means the sponsor account pays the fee. `resources` is the resource estimate from the simulation (`cpuInstructions`, `readBytes`, `writeBytes`, and `memoryBytes` when the RPC reports it), or `null` when the simulation does not return it. `feeCapStroops` is the configured `SETTLEMENT_FEE_CAP_STROOPS` or `null`, and `exceedsFeeCap` is `true` when the estimate is above it.

**Response `200` when it would be rejected:** `{ "ok": false, "code": "<code>" }`. Codes: `self-send`, `insufficient-balance`, `already-settled`, `contract-paused`, `over-cap`, `invalid-amount`, `simulation-failed`, or `contract-error-<n>` for any other contract error. Simulation failures also include `detail` and `sponsored`.

**Errors**

| Status | `error` | Cause |
|---|---|---|
| `400` | `missing required fields` | `recipientId` is absent |
| `400` | `invalid amount` (+ `reason`) | Missing, malformed or not positive |
| `400` | `wallet-not-setup` | The signed-in user has no wallet |
| `401` | `authentication required` / `invalid or expired session` | Missing or invalid Firebase token |
| `404` | `account not found` / `recipient not found` | No user record, or the recipient does not resolve to a wallet |
| `429` | `too many requests, please try again later` | Above 20 requests per minute per user |
| `502` | `preview-failed` | The simulation could not be run |
| `503` | `preview-unavailable` | `SETTLEMENT_MODE` is `v1` |

---

### 4.9 `GET /.well-known/stellar.toml`

Public. Returns the SEP-1 file as `text/plain` with `Access-Control-Allow-Origin: *`.

```
VERSION="2.0.0"
NETWORK_PASSPHRASE="Test SDF Network ; September 2015"

[DOCUMENTATION]
ORG_NAME="OmniPay"
ORG_URL="https://omnipay.website"
ORG_DESCRIPTION="OmniPay lets people send payments on the Stellar network by SMS when they are offline. Currently running on Stellar Testnet."
```

When `FEE_BUMP_SECRET` is set, the file also lists the sponsor account under `ACCOUNTS`. When SEP-10 is configured, it also lists `WEB_AUTH_ENDPOINT` (`https://<home domain>/auth`) and `SIGNING_KEY` (the server's SEP-10 public key).

---

### 4.10 `GET /auth` and `POST /auth` (SEP-10)

Public. SEP-10 web authentication. The wallet proves that it controls an account, and the server returns a one-hour session token. Both calls answer with `Access-Control-Allow-Origin: *` and `Cache-Control: no-store`, and are limited to 30 requests per minute.

**`GET /auth?account=<G... address>`**

```json
{
  "transaction": "AAAAAgAAAA...",
  "network_passphrase": "Test SDF Network ; September 2015"
}
```

`transaction` is a Stellar transaction with sequence number 0 that is never submitted. It is signed by the server's SEP-10 key and holds one `manageData` operation, `<home domain> auth`, with the account as the operation source. It is valid for 5 minutes.

**`POST /auth`** with `{ "transaction": "<challenge signed by the account>" }` (JSON or form encoded):

```json
{ "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..." }
```

The token is an HS256 JWT with the claims `iss` (`https://<home domain>/auth`), `sub` (the account), `iat`, `exp` (one hour later), `jti` and `home_domain`. The client sends it in the `x-wallet-session` header (a `Bearer ` prefix is accepted).

| Status | `error` | Cause |
|---|---|---|
| `400` | `invalid-account` | `account` is not a Stellar account address (GET) |
| `400` | `invalid-challenge` | The transaction is missing or is not a valid challenge from this server (POST) |
| `400` | `challenge-expired` | The challenge is older than its time bounds (POST) |
| `400` | `invalid-signature` | The account did not sign the challenge, or another key signed it (POST) |
| `400` | `challenge-already-used` | The challenge was already redeemed (POST) |
| `503` | `sep10-disabled` | SEP-10 is not configured on the server |

Used challenges are remembered in memory, so replay protection covers one server instance. Session errors on the routes that use the token: `401` `wallet-session-required`, `401` `invalid-session`, `401` `session-expired`.

---

### 4.11 `POST /api/wallet/register-key`

Registers the user's wallet key in contract v3 so that `settle_signed` can check that account's signatures. Needs `Authorization: Bearer <Firebase ID token>` and `x-wallet-session`. The body is empty. The key registered is the user's `walletPublic`, and the settlement signer must be an enabled signer on that account.

**Response `200`:**
```json
{
  "ok": true,
  "alreadyRegistered": false,
  "publicKey": "GBKJ77...",
  "txHash": "a1b2c3...",
  "contractId": "CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM"
}
```
When the key is already registered, the response is `{ "ok": true, "alreadyRegistered": true, "publicKey": "GBKJ77..." }` and no transaction is sent.

**Errors**

| Status | `error` | Cause |
|---|---|---|
| `401` | `authentication required` / `invalid or expired session` | Missing or invalid Firebase token |
| `401` | `wallet-session-required` / `invalid-session` / `session-expired` | Missing or invalid wallet session |
| `401` | `unauthorized sender` | No user record for the token |
| `401` | `wallet-session-mismatch` | The session account is not the user's wallet |
| `400` | `wallet-not-setup` | The user has no wallet yet |
| `409` | `different-key-registered` | The account already has another key. Use `rotate_key` on the contract to change it |
| `422` | `signer-not-enabled` | The settlement signer is not an enabled signer on the account |
| `422` | a contract or submission code | The contract call failed |
| `503` | `settlement-unavailable` / `sep10-disabled` | Settlement or SEP-10 is not configured |
| `500` | `internal error` | Unhandled exception |

---

### 4.12 `POST /api/send-signed`

Sends a payment that the user signed. The relay checks the signature, then calls `settle_signed`, where contract v3 checks it again against the registered key and stores the nonce. Needs `Authorization: Bearer <Firebase ID token>` and `x-wallet-session`. The sender is the signed-in user, so the body has no `senderId`, and it has no PIN.

**Request body:**
```json
{
  "recipientId": "juan_delacruz",
  "amount": "50.0000000",
  "requestId": "0123456789abcdef0123456789abcdef",
  "nonce": 1,
  "expiresAt": 1790000300,
  "signature": "base64-ed25519-signature"
}
```

| Field | Type | Required | Notes |
|---|---|---|---|
| `recipientId` | string | Yes | Recipient's UID, username or phone number |
| `amount` | number or string | Yes | Positive, at most 7 decimal places |
| `requestId` | string | Yes | Single-use globally; 16–128 chars of `A-Z a-z 0-9 _ -` |
| `nonce` | number or string | Yes | Unsigned 64-bit, single-use per account on-chain |
| `expiresAt` | number (seconds) | Yes | Unix time, in the future and at most 86,400 seconds ahead |
| `signature` | string (base64) | Yes | 64-byte Ed25519 signature over the v2 payload, made with the key registered for the account |

**Signed payload (v2):** the bytes `OMNIPAY-v2`, the SHA-256 of the network passphrase, then the XDR (ScVal) encodings of the contract address, the Request ID, `from`, `to` and the token, then the amount in stroops (i128, big-endian), the nonce (u64, big-endian) and `expiresAt` (u64, big-endian). `Signature.js` (`buildSignedPayloadV2`) builds it, and the contract's `payload()` returns the same bytes. The signature must be sent as base64 of the raw 64 bytes.

**Response `200`:**
```json
{
  "ok": true,
  "txHash": "faebe2d3...",
  "sorobanTxHash": "faebe2d3...",
  "newSenderBalance": 4765.2886,
  "relayId": "relayDocId123"
}
```

**Errors**

| Status | `error` | Cause |
|---|---|---|
| `400` | `missing required signed-payload fields` | A required field is absent |
| `400` | `invalid-requestid` / `invalid amount` | Format not allowed |
| `401` | `invalid signature` (+ `reason`) | Checked by the relay before submitting. Reasons: `missing-signature-or-key`, `missing-field`, `invalid-expiry`, `expired`, `expiry-too-far`, `invalid-public-key`, `malformed-signature`, `signature-mismatch`, `invalid-amount`, `invalid-nonce` |
| `401` | `wallet-session-required` / `invalid-session` / `session-expired` / `wallet-session-mismatch` | Wallet session problems |
| `404` | `recipient-not-found` | The recipient does not resolve to a user with a wallet |
| `409` | `key-not-registered` | The user's key is not registered in the contract yet. Call `POST /api/wallet/register-key` first |
| `422` | `self-send`, `insufficient-balance`, `signer-not-enabled` and others (+ `detail`) | Business-rule or settlement failure |
| `422` | `signature-expired`, `expiry-too-far`, `nonce-used`, `invalid-signature`, `key-not-registered`, `signature-required`, `already-settled`, `contract-paused`, `over-cap` | The contract rejected the call. A signature that does not match the payload gives `invalid-signature` |
| `202` | `queued` (+ `queued: true`, `status`, `detail`, `relayId`) | The settlement failed for a temporary reason and the payment is waiting in the retry queue. It is not an error and nothing is lost. The signature expiry still applies to the retry, so a payment that stays queued past `expiresAt` ends as `failed` |
| `503` | `settlement-unavailable` / `sep10-disabled` | Settlement or SEP-10 is not configured |
| `500` | `internal error` | Unhandled exception |

Every error that creates a relay record includes its `relayId`. Rate limited to 20 requests per minute.

---

## 5. Monitoring dashboard endpoints (admin)

All endpoints in this section require `X-Admin-Key: <ADMIN_API_KEY>`.

| Status | Body | Cause |
|---|---|---|
| `503` | `{ "error": "admin endpoints disabled — set ADMIN_API_KEY" }` | `ADMIN_API_KEY` is not configured |
| `401` | `{ "error": "unauthorized" }` | Header missing or wrong |

### Dashboard (`/admin`, `admin.html` + `admin.js`)

A single-page dashboard for every relay request, including rejected ones from unknown senders. It does not need a page refresh.

| Area | Behavior |
|---|---|
| Access | Admin key entry screen. The key is sent as `X-Admin-Key` and kept in `sessionStorage` only. A wrong key returns to the gate with "Invalid admin key". |
| Live sync | Uses `GET /api/relay-transactions/stream`. Shows "Live · Firestore". If the stream drops it reconnects, then falls back to polling every 5 s. |
| KPI cards | Total requests (latest 200), Settled with success rate and total XLM settled, In progress, Rejected, Failed |
| Outcome breakdown | Stacked bar for Settled / In progress / Rejected / Failed, plus the top four rejection reasons |
| Filters | Status chips, channel filter (SMS, Signed API, App), search by sender, phone, recipient, reason or Request ID |
| Request card | Amount, sender → recipient, status pill, channel badge, five-stage tracker (Received, Validated, Submitted, Confirmed, Settled), human-readable rejection reason |
| Details view | Relay ID, sender, recipient, phone, signature result, Request ID, nonce, received time, full status timeline, Explorer links for the Payment TX and the Contract TX |
| Replay audit | Enter a Request ID to call `GET /api/replay-audit/:requestId` |
| Settlement preview | Enter a sender, a recipient and an amount to call `POST /api/admin/settlement-preview`. Shows the estimated fee, who pays it, the Soroban resources and whether contract v2 would accept the settlement. Nothing is submitted. |

### 5.1 `GET /api/relay-transactions`

Latest relay records across all channels.

| Param | Type | Notes |
|---|---|---|
| `status` | string | Optional filter, e.g. `?status=settled` (needs a Firestore composite index on first use; Firestore logs a link) |
| `limit` | number | Default 50, maximum 200 |

**Response `200`:**
```json
{
  "transactions": [
    {
      "id": "relayDocId123",
      "channel": "sms",
      "senderPhone": "+639121083548",
      "senderId": "firebaseUid123",
      "senderUsername": "christian0121",
      "recipient": "aidan123",
      "recipientUsername": "aidan123",
      "amount": 50,
      "status": "settled",
      "statusHistory": [
        { "status": "received",  "at": 1791554286000 },
        { "status": "validated", "at": 1791554286500 },
        { "status": "submitted", "at": 1791554287000 },
        { "status": "confirmed", "at": 1791554288000 },
        { "status": "settled",   "at": 1791554290000 }
      ],
      "signatureValidation": { "result": "passed", "reason": null, "checkedAt": 1791554286300 },
      "txHash": "faebe2d33e599fc8fff420c520e454ca70c1810852b361de7374ac68d1a12d2b",
      "sorobanTxHash": "d4e5f6...",
      "sorobanContractId": "CCR4IAHHPOKX6SEM2ED5N5AKIO4QRBEJ7AA5UH4LZYBUTRAIH7XTD6TH",
      "sorobanRecordStatus": "recorded",
      "createdAt": { "_seconds": 1791554286, "_nanoseconds": 0 }
    }
  ]
}
```
`senderUsername` and `recipientUsername` are looked up from the user directory (cached for 60 s) and may be empty. `createdAt` / `updatedAt` are Firestore timestamp objects. `signatureValidation.result` is `passed` or `failed`; a failed result carries the `reason`. Each `statusHistory` entry has `status`, `at` (ms) and an optional `detail`.

A rejected request has `status: "validation_failed"` and the reason in the last `statusHistory` entry's `detail` (for example `duplicate-request`, `nonce-reused`, `bad-signature:timestamp-out-of-window`, `unknown-sender`, `malformed-command`).

**Errors:** `500` `{ "error": "internal error" }` on Firestore failure (plus the table above).

### 5.2 `GET /api/relay-transactions/stream`

Server-sent event stream fed by a Firestore `onSnapshot` listener on the latest 200 records.

- Content type `text/event-stream`. The first line is `retry: 5000`.
- Each change pushes the **full list**: `data: {"transactions":[ ... ]}` (same item shape as §5.1).
- Heartbeat comment `: ping` every 25 s. Each stream closes after 50 minutes; the client reconnects.
- At most **5** open streams; above that the server answers `429` `{ "error": "too many open streams" }`.

### 5.3 `GET /api/relay-transactions/:id`

One relay record, same shape as an item in §5.1. `:id` is the relay document ID. **Errors:** `404` `{ "error": "not found" }`, `500` `{ "error": "internal error" }`.

### 5.4 `GET /api/replay-audit/:requestId`

Shows what happened to a signed Request ID, including every replay attempt. Evidence that a replay does not settle twice.

**Response `200`:**
```json
{
  "requestId": "12ed09456ef05a6b343c4b294052a5e6",
  "status": "processed",
  "channel": "sms",
  "txHash": "faebe2d33e59...",
  "settlements": 1,
  "replayCount": 3,
  "lastReplayAt": "2026-10-09T14:05:00.000Z",
  "lastReplayChannel": "sms"
}
```
`settlements` is `1` when a transaction hash is recorded and `0` otherwise. **Errors:** `404` `{ "error": "not found" }` (Request ID never claimed), `500`.

### 5.5 `POST /api/reconcile-balance/:userId`

Forces a user's Firestore `xlmBalance` to match the on-chain Stellar balance.

**Response `200`:** `{ "ok": true, "userId": "firebaseUid123", "xlmBalance": 4815.2886 }`

**Errors:** `404` `user not found` · `400` `user has no walletPublic on file` · `502` `could not read balance from Stellar/Horizon` · `500` `internal error`

### 5.6 `POST /api/admin/settlement-preview`

Simulates a settlement between two users without submitting a transaction. The dashboard's Settlement preview tool calls it. Available when `SETTLEMENT_MODE=v2`. Unlike `POST /api/settlement-preview` it does not use the signed-in user as the sender and it does not check the Firestore balance.

**Request body:**
```json
{ "senderId": "atilano", "recipientId": "juan_delacruz", "amount": "25" }
```

| Field | Type | Required | Notes |
|---|---|---|---|
| `senderId` | string | Yes | Sender's UID, username, wallet or phone number |
| `recipientId` | string | Yes | Recipient's UID, username, wallet or phone number |
| `amount` | number or string | Yes | Positive, at most 7 decimal places |

**Response `200` when the contract would accept the settlement** (values are an example):
```json
{
  "ok": true,
  "code": null,
  "estimatedFeeStroops": "316295",
  "estimatedFeeXlm": "0.0316295",
  "sponsored": true,
  "resources": { "cpuInstructions": 2345678, "readBytes": 1280, "writeBytes": 416 },
  "feeCapStroops": null,
  "exceedsFeeCap": false,
  "sender": "atilano",
  "recipient": "juan_delacruz"
}
```

**Response `200` when it would be rejected:** `{ "ok": false, "code": "<code>", "sender": "...", "recipient": "..." }`. Codes are the same as for `POST /api/settlement-preview`.

**Errors**

| Status | `error` | Cause |
|---|---|---|
| `400` | `missing required fields` | `senderId` or `recipientId` is absent |
| `400` | `invalid amount` (+ `reason`) | Missing, malformed or not positive |
| `401` | `unauthorized` | Admin key missing or wrong |
| `404` | `sender not found` / `recipient not found` | The identifier does not resolve to a user with a wallet |
| `429` | `too many requests, please try again later` | Above the admin action limit |
| `502` | `preview-failed` | The simulation could not be run |
| `503` | `preview-unavailable` | `SETTLEMENT_MODE` is `v1` |

---

### 5.7 `GET /api/admin/reconciliation`

The latest reconciliation run and the rows that need attention. The data is written by `node scripts/run-indexer.js` (see [docs/reconciliation.md](docs/reconciliation.md)), so this endpoint shows the result of the latest run and does not compute anything per request. It shares the admin action limit (60 per 10 minutes).

**Response `200`:**
```json
{
  "run": {
    "at": 1797120000000,
    "contractId": "CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM",
    "summary": {
      "total": 438,
      "checked": 141,
      "matched": 141,
      "mismatch": 0,
      "missingOnChain": 0,
      "notChecked": 295,
      "orphanChainEvents": 2,
      "statusMismatch": 0,
      "matchedPercent": 100
    },
    "indexed": { "fetched": 147, "settled": 143 },
    "coverageFromMs": 1796637000000
  },
  "flagged": []
}
```
`run` is `null` before the first run. `flagged` holds up to 200 rows, newest first, with the status `mismatch`, `missing_on_chain`, `orphan_chain_event` or `status_mismatch`. Each row has `kind`, `relayId`, `txHash`, `channel`, `createdAt`, `checkedAt`, `status`, `reasons` (for example `amount`, `recipient`, `sender`, `no-relay-record`) and `details` (the relay value and the chain value). The response has `Cache-Control: no-store`. The values above are an example.

**Errors:** `401` `unauthorized` · `503` admin endpoints disabled · `500` `internal error`

### 5.8 `GET /api/admin/retry-queue`

The jobs in the retry queue. The page `/retry-queue.html` reads this endpoint. It shares the admin action limit.

**Response `200`:**
```json
{
  "counts": { "pending": 0, "processing": 0, "done": 1, "dead": 0, "review": 0 },
  "jobs": [
    {
      "relayId": "relayDocId123",
      "requestId": "5f87f550cc7e6328ec...",
      "mode": "api",
      "amount": 5,
      "status": "done",
      "attempts": 3,
      "maxAttempts": 6,
      "nextAttemptAt": null,
      "lastError": null,
      "lastErrorCode": null,
      "txHash": "24f1a84cd3b0...",
      "createdAt": 1797120000000,
      "updatedAt": 1797120037000,
      "history": []
    }
  ]
}
```
`status` is `pending` (waiting for its next attempt), `processing` (a worker holds the lease), `done` (settled), `dead` (all attempts used) or `review` (the contract says the request was settled but no transaction hash could be found, so it needs a person to look). `jobs` holds the 50 most recently updated jobs. The values above are an example.

**Errors:** `401` `unauthorized` · `503` `{ "error": "retry queue is off" }` when `RETRY_QUEUE=off` or `SETTLEMENT_MODE` is not `v2` · `500` `internal error`

---

## 6. User endpoints (Firebase ID token)

All endpoints in this section require `Authorization: Bearer <Firebase ID token>`. Missing header → `401` `{ "error": "authentication required" }`. Invalid or expired token → `401` `{ "error": "invalid or expired session" }`.

### 6.1 `GET /api/my-transactions`

The signed-in user's own relay records (latest 200, newest first), used by the app History screen.

**Response `200`:**
```json
{
  "transactions": [
    {
      "id": "relayDocId123",
      "channel": "sms",
      "recipient": "aidan123",
      "amount": 50,
      "status": "settled",
      "statusHistory": [ { "status": "received", "at": 1791554286000, "detail": null } ],
      "signatureValidation": { "result": "passed", "reason": null },
      "txHash": "faebe2d3...",
      "sorobanTxHash": "d4e5f6...",
      "createdAt": 1791554286000
    }
  ]
}
```
Limit: 30 requests per minute per user. **Errors:** `500` `{ "error": "could not load transactions" }`.

### 6.2 `GET /api/my-transactions/stream`

Live version of §6.1 (server-sent events). Each change pushes `data: {"transactions":[ ... ]}`. Heartbeat every 25 s, lifetime 50 minutes, at most **3** open streams per user (`429` `too many open streams` above that).

### 6.3 `GET /api/search-recipients?q=<text>`

Finds other users by name, username or phone. **Requires internet**; it is not available in Offline Mode, where the app lists only the user's saved contacts (§6.4). `q` shorter than 2 characters returns `{ "results": [] }`. Returns at most 8 results; names and phone numbers are masked according to each user's privacy settings.

**Response `200`:** `{ "results": [ { "uid", "name", "username", "phone", "walletPublic" } ], "selfMatch": false }` (`selfMatch` is `true` when the only match is the caller). Limits: 30 per minute and 300 per hour. **Errors:** `500` `search unavailable`.

### 6.4 `GET /api/contacts` and `PUT /api/contacts`

Saved contacts are what the app offers as recipients when the device is offline, so a user must add the people they plan to pay by **SMS Pay** while online (**Settings, Contacts, Add contact**).

`GET` → `{ "contacts": [ ... ], "updatedAt": <ms> }`. `PUT` with `{ "contacts": [ ... ] }` replaces the list and returns the sanitized list and `updatedAt`. **Errors:** `404` `account not found`, `400` `invalid contacts`, `500`.

### 6.5 `GET /api/privacy-settings` and `POST /api/privacy-settings`

`GET` → `{ "privacy": { ... } }`. `POST` with `{ "privacy": { <flag>: true|false, ... } }`. Every known flag must be a boolean. Returns `{ "privacy": { ... } }`. **Errors:** `400` `privacy settings required` / `invalid value for <flag>`, `404`, `500`.

### 6.6 `POST /api/change-phone`

Changes the mobile number linked to the account (used by SMS payments). Body `{ "phone": "+63 912 345 6789", "deviceId": "..." }`. Requires a recent sign-in (within 10 minutes). Both the old and new numbers get a notification SMS.

**Response `200`:** `{ "ok": true, "phone": "+63 912 345 6789" }`

**Errors:** `400` `invalid-phone` / `same-phone` · `403` `recent-verification-required` · `404` `account not found` · `409` `phone-in-use` · `500` `could not change number`. Limit: 5 per hour per user.

### 6.7 `POST /api/activity/login`

Records a sign-in and reports a new device or a wallet-key change. Body `{ "deviceId": "<random id stored in the browser>" }`. Response `200`: `{ "alerts": [ { "type": "new-device" | "key-changed", "device": "Chrome on Android", "location": "Manila, PH" } ] }`. The first device seen for an account is the baseline and raises no alert. IP addresses are stored masked.

### 6.8 `POST /api/activity/event`

Records a client event. Body `{ "type": "password-changed" | "profile-updated" | "logout", "deviceId": "..." }`. Other types return `400`.

### 6.9 `GET /api/activity`

Up to 60 recent activity events and the signed-in devices. Optional query `deviceId` marks the current device. Response `200`: `{ "events": [ ... ], "devices": [ { "label", "firstSeen", "lastSeen", "thisDevice" } ] }`.

Event types: `login`, `new-device`, `key-changed`, `password-changed`, `profile-updated`, `privacy-changed`, `phone-changed`, `logout`, `payment-sent`, `payment-rejected`, `payment-pending`.

---

## 7. Relay record lifecycle

Every request is tracked in `omnipay_relay_transactions`, including rejected ones.

```
received → validation_failed
received → validated → submitted → confirmed → settled
received → validated → submitted → failed
```

| Status | Meaning |
|---|---|
| `received` | Request received |
| `validation_failed` | Authentication or validation failed. Never reaches the payment or the contract |
| `validated` | Passed all relay and backend checks |
| `submitted` | XLM payment submitted to the Stellar network |
| `confirmed` | Payment accepted by Stellar Testnet (`txHash` stored) |
| `settled` | Payment recorded; Soroban record written (or attempted, see `sorobanRecordStatus`) |
| `failed` | Settlement or processing could not be completed |
| `queued` | The settlement failed for a temporary reason and is waiting in the retry queue. It continues to `confirmed` and `settled`, or ends as `failed` with the detail `retry-exhausted` |

Each record keeps `statusHistory` (status, timestamp, optional `detail`). Common `detail` values: `signature-required`, `no-registered-signing-key`, `bad-signature:<reason>`, `duplicate-request`, `nonce-reused`, `invalid-requestid`, `claim-error`, `pin-locked`, `wallet-not-setup`, `incorrect-pin`, `recipient-not-found`, `insufficient-balance`, `self-send`, `unknown-sender`, `malformed-command`, `malformed-transaction`, `sender-not-found`, `xdr-mismatch:<reason>`, `settlement-signer-not-configured`, `settlement-signer-not-enabled`, `internal-error`.

Soroban fields on the record: `sorobanTxHash`, `sorobanContractId`, `sorobanRecordStatus` (`recorded` or `failed`), `sorobanRecordError`. In v2 mode the record also stores `settlementPath` (`v2-atomic`), `feeBumped`, `estimatedFeeStroops` (the fee estimated by the simulation, as a string of stroops) and, when a sponsor paid the fee, `feeSponsor`.

---

## 8. SMS command reference

Sent as plain text to the gateway number **09612490625** (+63 961 249 0625).

| Command | Format | Example |
|---|---|---|
| Send payment (signed) | `SEND <amount> <recipient> <pin> SIG <timestamp> <nonce> <requestId> <signature>` | Built by the app: **Send via SMS → Sign & Prepare SMS** |
| Send payment (unsigned) | `SEND <amount> <recipient> <pin>` | Accepted only when `REQUIRE_SIGNED_SMS=false` |
| Check balance | `BAL <pin>` or `BALANCE <pin>` | `BAL 1234` |

`<recipient>` can be another user's registered mobile number or username. `<amount>` has at most 7 decimals.

> **Contacts required offline.** In the app, offline recipient search shows only saved contacts. The recipient must be added under **Settings, Contacts** while online before the sender goes offline. A recipient typed by hand that the relay cannot find is rejected with `validation_failed`, detail `recipient-not-found`.

Example replies:
- `OmniPay: Sent 50 XLM to aidan123. TX: faebe2d33e59... New balance: 4815.2886 XLM.`
- `OmniPay: You received 50 XLM from christian0121. New balance: 4865.2886 XLM.` (sent to the recipient)
- `OmniPay: Your balance is 4815.2886 XLM.`
- Rejection replies: see §4.4.

The signing happens on the device with no network access; the signed message is handed to the phone's SMS app and travels over the cellular network, not mobile data or Wi-Fi.

---

## 9. Soroban settlement

> **Deprecated.** Contract v1 is no longer in use. This section is kept for reference and describes the relay path used only when `SETTLEMENT_MODE=v1`. The active path uses contract v2, see [§9.1](#91-settlement-contract-v2-sprint-2).

When `SOROBAN_CONTRACT_ID` is set, each settled payment is recorded on the contract **after** the XLM payment succeeds.

| Item | Value |
|---|---|
| Contract (Testnet) | `CCR4IAHHPOKX6SEM2ED5N5AKIO4QRBEJ7AA5UH4LZYBUTRAIH7XTD6TH` |
| RPC | `SOROBAN_RPC_URL` (default `https://soroban-testnet.stellar.org`) |
| Function | `SOROBAN_SETTLE_FUNCTION` (default `settle`) |
| Call | `settle(request_id: string, sender: Address, recipient: Address, amount: i128)`, amount in stroops (7 decimals). `request_id` is the signed Request ID (the relay id when the request was unsigned) |
| Signer | Settlement signer (`SETTLEMENT_SIGNER_SECRET`); the user must have enabled it on their Stellar account |
| Idempotency | Contract error `#2` (`AlreadyRecorded`) is handled: logged as already recorded, no second record, no second payment |
| Send retry | `sendTransaction` retried up to `SOROBAN_SEND_ATTEMPTS` (default 3) on `TRY_AGAIN_LATER`, with `SOROBAN_SEND_RETRY_DELAY_MS` (default 1500) steps |
| Confirmation | `getTransaction` polled up to `SOROBAN_POLL_ATTEMPTS` (default 30) times every `SOROBAN_POLL_INTERVAL_MS` (default 1000). `FAILED` and timeout are not retried (`soroban-transaction-failed`, `soroban-confirmation-timeout`) |
| Failure after payment | The payment stays settled. The relay record keeps `txHash`, sets `sorobanRecordStatus: "failed"` and `sorobanRecordError`, the user event log shows "payment settled; contract record pending", and `sorobanTxHash` is `null` in the API response |
| Startup checks | The contract ID must be a valid `C...` address and `stellar-sdk` must be v11 or newer |
| No contract ID | The server logs a warning at startup and settles on Horizon only (`services.soroban` is absent from `/health`) |

**Verify on-chain:** open `https://stellar.expert/explorer/testnet/tx/<txHash>` for the payment and `https://stellar.expert/explorer/testnet/tx/<sorobanTxHash>` for the contract call. Both are shown with Explorer links in the dashboard.

### 9.1 Settlement contract v2 (Sprint 2)

| Item | Value |
|---|---|
| Contract (Testnet) | `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM` |
| Explorer | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM) |
| Wasm hash | `f002a6599adfd944cd983a401ff4a594aa8481d398f508a4e6d79d863178bf6d` |
| Version | 0.2.0 |
| Source and tests | `contract/src/lib.rs`, `contract/src/test.rs` (30 tests) |
| Manifest | `deployments/testnet.json` |
| TypeScript bindings | `bindings/omnipay-settlement` |

v2 transfers the asset through the token contract (the native XLM Stellar Asset Contract on Testnet) and records the settlement in the same transaction. The transfer and the record succeed or fail together, so a settlement record cannot exist without its payment.

**Functions**

| Function | Caller | Description |
|---|---|---|
| `initialize(admin: Address)` | Once | Sets the admin. Fails with `AlreadyInitialized` if called again. |
| `settle(request_id: String, from: Address, to: Address, token: Address, amount: i128)` | `from` authorizes | Transfers `amount` of `token` from `from` to `to`, stores the record under `request_id` and emits `settled`. Amount is in stroops (7 decimals). |
| `pause(caller)` / `unpause(caller)` | Admin | Stops or resumes `settle`. |
| `set_cap(caller, cap: i128)` | Admin | Maximum amount per settlement. `0` means no cap. |
| `set_admin(caller, new_admin)` | Admin | Transfers the admin role. |
| `upgrade(caller, new_wasm_hash)` | Admin | Replaces the contract code in place. |
| `get(request_id)` | Anyone | Returns the stored settlement, or nothing if unknown. |
| `is_settled(request_id)` | Anyone | Returns whether the Request ID is stored. |
| `config()` | Anyone | Returns the admin, pause state and cap. |
| `version()` | Anyone | Returns the contract version. |

Admin functions take the calling address as the `caller` argument and fail with `NotAdmin` when it is not the admin.

**Errors**

| Name | Code | Cause |
|---|---|---|
| `InvalidAmount` | 1 | Amount is zero or negative |
| `AlreadyRecorded` | 2 | `request_id` is already stored |
| `SameParty` | 3 | `from` and `to` are the same account |
| `Paused` | 4 | Contract is paused |
| `OverCap` | 5 | Amount is above the cap |
| `NotAdmin` | 6 | Caller is not the admin |
| `NotInitialized` | 7 | `initialize` has not been called |
| `AlreadyInitialized` | 8 | `initialize` was already called |

**Events:** `init`, `paused`, `unpaused`, `cap_set`, `admin_set`, `upgraded` and `settled` (data: request ID, token, amount).

**Verified on Testnet**

| Step | Result |
|---|---|
| `initialize` | Admin set |
| `settle("week1-test-001", …)` | 1 XLM moved through the native token contract and recorded |
| `settle("week1-test-002", …)` | 2 XLM moved and recorded |
| `settle("week1-test-003", …)` | 0.5 XLM moved and recorded |
| Repeated Request ID | Rejected with `AlreadyRecorded` (`#2`) |

Transaction links are in [docs/week1-evidence.md](docs/week1-evidence.md).

**Verified through the relay (Week 2)**

| Step | Result |
|---|---|
| Payment from the web app (signed API) | One `settle` transaction on v2, status `settled` |
| Payment by SMS | One `settle` transaction on v2, status `settled` |
| Fee-bumped settlement | The sponsor account is the fee source and the transaction lists an inner transaction |
| Same SMS sent twice | The second request is rejected by the relay with `duplicate-request` |
| `simulate` with a used Request ID | Rejected by the contract with `Error(Contract, #2)` |

Transaction links are in [docs/week2-evidence.md](docs/week2-evidence.md).

**Relay status:** the relay endpoints in §4 call contract v2 by default. The relay calls `settle(request_id, from, to, token, amount)` with the native XLM token contract, signs with the settlement signer and, when `FEE_BUMP_SECRET` is set, wraps the transaction in a fee-bump transaction paid by the sponsor account. If the sponsored submission is rejected, the plain transaction is submitted and the sender pays the fee. The v1 `settle(request_id, sender, recipient, amount)` signature differs from the v2 signature above.

**Relay configuration**

| Variable | Purpose |
|---|---|
| `SETTLEMENT_MODE` | `v2` (default) or `v1` |
| `SOROBAN_V2_CONTRACT_ID` | Contract used in v2 mode. Defaults to `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM` |
| `FEE_BUMP_SECRET` | Optional. Secret key of the sponsor account. When unset, the sender pays the network fee |
| `SETTLEMENT_FEE_CAP_STROOPS` | Optional. A settlement whose estimated fee is above this many stroops is refused with `fee-cap-exceeded` before it is signed. Unset or non-numeric means no cap |

**CLI scripts** (`scripts/`, run from inside that folder): `00-check.sh` checks the setup, `01-build.sh` builds, `02-deploy.sh` deploys and records the result through `03-manifest.sh`, `04-verify-existing.sh` checks the listed contracts and `05-invoke.sh` invokes `get`, `simulate` or `settle` on contract v2, `11-links.sh` prints Stellar Expert links for the manifest and `12-bindings.sh` generates the TypeScript bindings into `bindings/omnipay-settlement`. `00-preflight.sh` runs the preflight checks. Shared settings are in `env.sh`.

---

### 9.2 Settlement contract v3 (Sprint 2, Week 3)

The v2 contract was upgraded in place with `upgrade` and `migrate`, so the contract ID is unchanged.

| Item | Value |
|---|---|
| Contract (Testnet) | `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM` |
| Wasm hash | `3e36711509886503ed670593e80a2d8943e1d69f0eab0c5b3b1d5c39a69ad6f4` |
| `version()` / `storage_version()` | 3 / 3 |
| Source and tests | `contract/src/lib.rs`, `contract/src/` (84 tests) |
| Evidence | `docs/week3-evidence.md` |

| Function | Who can call | Purpose |
|---|---|---|
| `register_key(account, public_key)` | The account | Stores the ed25519 key whose signatures `settle_signed` accepts for the account |
| `rotate_key(account, new_public_key)` | The account | Replaces the stored key. Fails with `KeyNotRegistered` when there is none and with `KeyUnchanged` when the key is the same. Emits `key_rot` |
| `revoke_key(account)` | The account | Removes the key |
| `settle_signed(request_id, from, to, token, amount, nonce, expires_at, signature)` | The payer (authorizes) | Verifies the signature with `ed25519_verify`, stores the nonce, then settles like `settle` |
| `settle(...)` | The payer | Fails with `SignatureRequired` when the payer has a registered key |
| `get_key(account)`, `is_nonce_used(from, nonce)`, `payload(...)` | Anyone | Read the key, a nonce flag, or the exact bytes that `settle_signed` verifies |
| `migrate(caller)` | Admin | Run once after the upgrade. Sets `storage_version` to 3 and keeps all v2 data |
| `storage_version()` | Anyone | Layout version of the stored data |

| Error | Code | Meaning |
|---|---|---|
| `KeyNotRegistered` | 9 | The account has no registered key |
| `SignatureRequired` | 10 | The account has a key, so plain `settle` is refused |
| `SignatureExpired` | 11 | `expires_at` is in the past |
| `ExpiryTooFar` | 12 | `expires_at` is more than 86,400 seconds ahead |
| `NonceUsed` | 13 | The nonce was already used for this account |
| `AlreadyMigrated` | 14 | `migrate` was already run |
| `KeyUnchanged` | 15 | `rotate_key` was given the stored key |

Codes 1 to 8 are unchanged from v2. A signature that does not match the payload aborts the transaction with a crypto error, which the relay reports as `invalid-signature`. Events added: `key_set`, `key_rot`, `key_gone` and `migrated`. Rejected calls stop at the RPC simulation and have no transaction hash.

---

## 10. Rate limits and security headers

| Scope | Limit |
|---|---|
| Inbound SMS commands | 10 per sender per 60 s (in memory) |
| `POST /api/send`, `POST /api/submit-payment`, `POST /api/wallet/register-key`, `POST /api/send-signed` | 20 per minute |
| `GET /auth`, `POST /auth` | 30 per minute |
| `GET /api/search-recipients` | 30 per minute and 300 per hour per user |
| `GET /api/my-transactions` | 30 per minute per user |
| `/api/activity/*` | 30 per minute per user |
| `/api/contacts` | 30 per minute |
| `POST /api/privacy-settings` | 20 per minute |
| `POST /api/settlement-preview` | 20 per minute per user |
| `POST /api/admin/settlement-preview` | 60 per 10 minutes, shared with the other admin user actions |
| `POST /api/change-phone` | 5 per hour per user |
| Admin stream | 5 open streams |
| User stream | 3 open streams per user |
| PIN attempts | 5 wrong attempts → 15 minute lockout (in memory) |

Rate-limited responses return `429` `{ "error": "too many requests, please try again later" }`.

Security headers: `helmet` with a Content Security Policy (script, style, font and connect sources are restricted to the app, Firebase, the Stellar Horizon testnet and the CDNs it uses; `frame-ancestors 'none'`). CORS is limited to `ALLOWED_ORIGINS` and allows `GET` and `POST` for cross-origin callers; the web app and the dashboard are served from the same origin as the API. `trust proxy` is enabled for Render.

---

## 11. Firestore data model

Firestore is used for application state only.

| Access path | Used by | Auth boundary |
|---|---|---|
| **Firebase Client SDK** | `script.js` / `index.html` (browser) | Firestore Security Rules |
| **Firebase Admin SDK** | `server.js`, `Relay.js` | Trusted server context (bypasses rules); powers every endpoint above |

| Collection | Written by | Purpose | Key fields |
|---|---|---|---|
| `users` | Client + server | One doc per user (Firebase UID) | `phone`, `username`, `walletPublic`, `smsPinHash`, `smsPinSalt`, `xlmBalance`, `transactions[]`, `contacts`, `privacy`, `knownDevices`, `lastKnownWalletPublic` |
| `usernames` | Client | Username → UID lookup | doc id = lowercased username |
| `omnipay_events` | Server | Activity/error feed shown in the app | `userId`, `icon`, `message`, `type`, `createdAt` |
| `omnipay_sms_events` | Server | Inbound-SMS idempotency ledger | `kind`, `status`, `senderPhone`, `messageHash`, `createdAt` |
| `omnipay_relay_transactions` | Server | Transaction lifecycle ledger behind the dashboard | `channel`, `senderId`, `senderPhone`, `recipient`, `amount`, `signedPayload`, `signatureValidation`, `status`, `statusHistory[]`, `txHash`, `sorobanTxHash`, `sorobanContractId`, `sorobanRecordStatus`, `sorobanRecordError`, `settlementPath`, `feeBumped`, `estimatedFeeStroops`, `feeSponsor`, `createdAt`, `updatedAt` |
| `relay_requests` | Server (`Relay.js`) | Replay protection: one doc per Request ID, created once | `requestId`, `senderId`, `nonce`, `channel`, `relayId`, `status`, `txHash`, `sorobanTxHash`, `replayCount`, `lastReplayAt`, `lastReplayChannel`, `expiresAt` |
| `omnipay_used_nonces` | Server (`Relay.js`) | Replay protection: one doc per `senderId:nonce` | `senderId`, `requestId`, `createdAt`, `expiresAt` |
| `users/{uid}/activity` | Server | Sign-in and security event log | `type`, `device`, `location`, `ip` (masked), `detail`, `createdAt` |

Notes
- The Firebase web `apiKey` in `script.js` is public by design; protection comes from Firestore Security Rules (not stored in this repo, so review them before any production use; a client should never be able to write its own `xlmBalance`).
- The client listens to its own `users/{uid}` document with `onSnapshot`, which is how the app updates live.

---

## 12. End-to-end test cases

Run against the deployed server. Both wallets must be funded on Stellar Testnet. SMS limit: 10 per minute per sender.

| # | Case | Expected relay record / dashboard | Expected SMS reply |
|---|---|---|---|
| E1 | Valid signed `SEND`, phone with no Wi-Fi and no mobile data, correct PIN | `received → validated → submitted → confirmed → settled`; Payment TX and Contract TX open in the Explorer | `Sent ... XLM to ... TX: ...` |
| E2 | Same SMS sent again (same Request ID) | `validation_failed: duplicate-request`; `replayCount` +1; replay audit shows `settlements: 1` | `Duplicate request ignored. No additional payment was made.` |
| E3 | Amount or signature changed after signing | `validation_failed: bad-signature:signature-mismatch` | `Signature check failed. Payment not sent.` |
| E4 | Timestamp older than 5 minutes | `validation_failed: bad-signature:timestamp-out-of-window` | `Signature check failed. Payment not sent.` |
| E5 | New Request ID with a reused nonce | `validation_failed: nonce-reused` | `Duplicate request ignored. No additional payment was made.` |
| E6 | SMS from a number with no linked account | `validation_failed: unknown-sender`, "No linked account" badge | none |
| E7 | Same Request ID submitted to the contract again | `AlreadyRecorded` handled; no second contract record, no second payment | n/a (admin check) |
| E8 | Wrong admin key at the dashboard | Data endpoints return `401`; the dashboard shows "Invalid admin key"; no data returned | n/a |
| E9 | Dashboard stream interrupted | Status changes to Reconnecting, then Polling every 5 s, then Live again | n/a |

---

## 13. How to replicate and verify

### Reviewer (no setup)

1. Open `https://omnipay-m6hl.onrender.com/admin` (or `https://omnipay.website/admin`) and enter the admin key supplied with the submission.
2. Open any **Settled** request, choose **View details**, and open **Payment TX** and **Contract TX** in the Stellar Explorer.
3. Paste a Request ID in **Replay audit** to see settlements, replay count and the original transaction.
4. Open `https://omnipay.website/health` to see Firestore, Horizon and Soroban status.

### Run locally

```bash
npm install
# create .env, see README for the full list. Minimum
# (the server exits at startup without FIREBASE_PROJECT_ID, STELLAR_HORIZON_URL
# or a readable service account file):
# FIREBASE_PROJECT_ID, FIREBASE_SERVICE_ACCOUNT_PATH, STELLAR_HORIZON_URL,
# SMS_GATEWAY_WEBHOOK_SECRET, ADMIN_API_KEY, SETTLEMENT_SIGNER_SECRET,
# REQUIRE_SIGNED_SMS=true
# Optional: SETTLEMENT_MODE (default v2), SOROBAN_V2_CONTRACT_ID, FEE_BUMP_SECRET,
# SOROBAN_CONTRACT_ID (only for SETTLEMENT_MODE=v1)
node server.js                 # expect: "Admin SDK initialized", then the "OmniPay SMS Relay online" banner with the port
curl http://localhost:3000/health
```

### Automated tests

```bash
npm test                       # offline Jest suites: relay, settlement and signature tests
node server.js --replay-check  # replay evidence (writes replay-evidence.json), expect RESULT: PASS
node server.js --proof-check   # signed success case + Soroban idempotency case, prints Explorer links (writes proof-evidence.json)
```

The offline tests cover signed-payload construction, tampering detection, the timestamp window, malformed-input handling, replay protection and the settlement module, including fee-bump and preview (last recorded run: 287 passed, 5 skipped, 292 total). The 5 live relay tests are skipped unless enabled:

```bash
RUN_LIVE_SMS_TESTS=true TEST_SENDER_PHONE=... TEST_SENDER_ID=... TEST_SENDER_SECRET=... \
TEST_RECIPIENT=... ADMIN_API_KEY=... npm run test:live
```
They run against `/dev/simulate-sms`, so the server must be running locally. They use valid signatures with a wrong PIN, so no funds move.

| Live test | Expected record |
|---|---|
| Unsigned `SEND` | `validation_failed`, `signature-required` |
| Tampered signature | `validation_failed`, `bad-signature:signature-mismatch` |
| Expired timestamp | `validation_failed`, `bad-signature:timestamp-out-of-window` |
| Replayed Request ID | 1st `incorrect-pin`; 2nd `validation_failed`, `duplicate-request` |
| Reused nonce | 1st `incorrect-pin`; 2nd `validation_failed`, `nonce-reused` |

### Simulate an SMS locally

```bash
curl -X POST http://localhost:3000/dev/simulate-sms \
  -H "Content-Type: application/json" \
  -d '{"sender":"09171234567","message":"SEND 50.0000000 juan_delacruz 1234 SIG <timestamp> <nonce> <requestId> <signature>"}'

curl -H "x-admin-key: $ADMIN_API_KEY" "http://localhost:3000/api/relay-transactions?limit=5"
curl -H "x-admin-key: $ADMIN_API_KEY" http://localhost:3000/api/replay-audit/<requestId>
```

### Real SMS test

First, while online, save the recipient under **Settings, Contacts**. Then in the app open **Send via SMS**, enter recipient, amount and SMS PIN, tap **Sign & Prepare SMS**, then send the prepared message to 09612490625. The relay server and the gateway phone must be online; coordinate a test window with the builder.

---

## 14. Known limitations

- **Fee sponsor funds:** the sponsor account holds Testnet XLM and pays the fee of every sponsored settlement. Refill it with Friendbot when it runs low. Without a sponsor, the sender pays the network fee.

- **OmniCard:** Deliverable 3 (optional stretch goal) is not included. The OmniCard screens in the app are a simulated UI demo only.
- **Two-step settlement (v1 mode):** the XLM payment and the contract record are two separate transactions. If the contract call fails after the payment settled, the record is marked `sorobanRecordStatus: "failed"` and the payment still shows on the dashboard. It is retried up to 3 times within the request; there is no deferred retry after all attempts fail.
- **In-memory counters:** PIN lockout and the SMS rate limit reset when the Render service restarts. Request ID and nonce records stay in Firestore.
- **Signing key:** the wallet signing key is held by the web client. A native Android SMS bridge is not part of this submission; the client hands the signed message to the phone's SMS app.
- **PIN in SMS:** the 4–6 digit PIN is still sent together with the signature in the SMS body (MVP-stage choice).
- **`/api/submit-payment`:** with SEP-10 configured, the wallet session must match the sender's registered wallet. The route has no Firebase login check. The signed XDR is bound to the sender's registered wallet, the recipient and the amount.
- **SEP-10 replay memory:** used challenges are kept in memory, so replay protection covers one server instance and resets when the service restarts.
- **Signed payments are opt-in:** an account that has not registered a key uses plain `settle`. `POST /api/send-signed` does not ask for the PIN, because the on-chain signature is the authorization on that route.
- **`REQUIRE_SIGNED_SMS=false`:** re-enables PIN-only SMS `SEND`; for legacy testing only.
- **Firestore TTL:** `expiresAt` is written on `relay_requests` and `omnipay_used_nonces`; enable a TTL policy on that field in the Firebase console to remove old entries automatically.
- **Admin key:** `ADMIN_API_KEY` is a single shared secret with no per-admin scoping. The reviewer key is shared privately and is rotated after the review.
- **Dashboard window:** the dashboard shows the latest 200 relay records; use the replay audit to look up older Request IDs.
- **Gateway dependency:** live SMS testing needs the gateway phone to be powered and online.
- **Scope:** Testnet only. Production security hardening, audits, telecom integration and Mainnet deployment are out of scope for this MVP (SOW Section 4.1).