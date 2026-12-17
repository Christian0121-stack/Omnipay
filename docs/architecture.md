# OmniPay architecture

![OmniPay architecture](architecture.png)

The picture is drawn from [`architecture.svg`](architecture.svg), which is plain text and can be edited. [`sequence-diagrams.md`](sequence-diagrams.md) shows the main flows step by step.

## Parts

| Part | What it does | Where |
| --- | --- | --- |
| Phone without internet | Sends a plain SMS command such as `SEND <amount> <recipient> <pin>` | The user's phone |
| Android SMS gateway | An Android phone running android-sms-gateway. It forwards each SMS to the server by webhook and sends the confirmation SMS back | `handleIncomingSms` in `server.js` |
| Web app (PWA) | Firebase login, signing in the app or with Freighter, and the pages for payments and contacts | `public/` |
| API and relay | Checks the webhook signature, the Ed25519 signature, the PIN, the nonce and request ID claim, the recipient and the balance before anything is settled | `server.js`, `Signature.js`, `SignedPayments.js` |
| SEP-10 auth | Challenge and response login for a wallet, with a one hour token. `stellar.toml` (SEP-1) is served from `/.well-known/` | `Sep10.js` |
| Settlement | Simulates the call, wraps it in a fee-bump transaction when a sponsor is set, and submits it with `settle` or `settle_signed` | `Settlement.js` |
| Retry queue worker | Keeps a payment that failed for a temporary reason, retries it with a growing delay and never settles it twice | `RetryQueue.js`, `RetryProcessor.js` |
| Event indexer | Reads the contract's `settled` events with `getEvents` and compares them with the relay records | `Indexer.js`, `RpcClient.js`, `ReconciliationApi.js` |
| Dashboards | `/admin`, `/reconciliation.html` and `/retry-queue.html`, all behind the admin key | `public/` |
| Firestore | Users, relay records, request and nonce claims, retry queue jobs and indexed chain events | Firebase |
| Fee sponsor account | A Testnet account that pays the network fee, so the sender only needs the payment amount | `FEE_BUMP_SECRET` |
| Soroban RPC | Simulation, submission and event reads | Stellar Testnet |
| Soroban contract v3 | `settle`, `settle_signed`, the key registry (`register_key`, `rotate_key`, `revoke_key`), pause, cap and upgrade. In-place upgrade of v2, same contract ID | `contract/src/lib.rs` |
| Native XLM | The Stellar Asset Contract moves the value inside the same transaction that records the settlement | Stellar Testnet |

Contract `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM`. Network passphrase and RPC URL are set through the environment variables listed in the README. Test XLM only.
