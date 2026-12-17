# Sequence diagrams

These diagrams show how the main flows of OmniPay work in the Week 4 code. They are written in Mermaid, which GitHub draws on this page.

Contract: `CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM` on Stellar Testnet. Test XLM only.

## 1. A payment by SMS or by `POST /api/send`

The relay checks the signature, the nonce, the Request ID and the PIN before anything reaches Stellar. The contract then settles the payment with `settle`. The settlement signer, which the user enabled on their own account, signs the transaction.

```mermaid
sequenceDiagram
    autonumber
    participant U as User phone
    participant G as SMS gateway
    participant R as Relay server
    participant F as Firestore
    participant C as Soroban contract

    U->>G: Signed SEND message by SMS
    G->>R: Webhook with the message
    R->>R: Check the gateway signature, drop duplicates, apply the rate limit
    R->>F: Create the relay record (received)
    R->>R: Verify the Ed25519 signature with the registered key
    Note over R: Refused here: signature-required, bad signature, timestamp out of window
    R->>F: Claim the Request ID and the nonce
    Note over R,F: Refused here: duplicate-request, nonce-reused
    R->>R: Check the PIN and find the recipient
    Note over R: Refused here: incorrect-pin, pin-locked, recipient-not-found, insufficient-balance, self-send
    R->>F: Status validated, then submitted
    R->>C: settle (moves the XLM and stores the Request ID)
    Note over C: Refused by the contract: paused, over cap, already settled
    C-->>R: Settled in one transaction
    R->>F: Status confirmed, balances, history, then settled
    R->>G: Confirmation message
    G->>U: SMS to the sender and the recipient
```

A payment sent from the app with `POST /api/send` follows the same steps from step 4. Only the entry point is different, and the answer comes back as JSON instead of an SMS. If the contract call fails for a temporary reason, the payment goes to the retry queue (diagram 3).

## 2. A payment signed for the contract

For `POST /api/send-signed`, the contract also checks the signature. The account first registers its key on the contract. The user must also hold a one hour wallet session (SEP-10).

```mermaid
sequenceDiagram
    autonumber
    participant W as Web app
    participant R as Relay server
    participant C as Soroban contract

    W->>R: GET /auth with the account
    R-->>W: Challenge transaction
    W->>R: POST /auth with the challenge signed by the wallet
    R-->>W: Wallet session token (one hour)
    W->>R: POST /api/wallet/register-key
    R->>C: register_key (the account public key)
    C-->>R: Key stored
    W->>R: POST /api/send-signed with amount, Request ID, nonce, expiry and signature
    R->>R: Check the session, the signature and the expiry
    R->>C: settle_signed
    Note over C: Checks the registered key, the expiry, the nonce and ed25519_verify, then settles
    C-->>R: Settled, the nonce is now used
    R-->>W: ok with the transaction hash
```

## 3. Retry queue

A payment that fails for a temporary reason is stored in Firestore and tried again with a growing delay. It cannot be settled twice.

```mermaid
sequenceDiagram
    autonumber
    participant R as Relay server
    participant Q as Retry queue (Firestore)
    participant W as Worker
    participant N as Stellar network
    participant U as User

    R->>N: Submit the settlement
    N--xR: Busy, timeout or network error
    R->>Q: Create one job (job id equals relay id)
    R->>U: Your payment is queued
    loop Every 5 seconds
        W->>Q: Take the next due job with a lease
    end
    W->>N: Ask about every earlier transaction hash
    alt An earlier attempt succeeded
        W->>R: Finish the payment with that hash, send nothing
    else An earlier attempt may still be included
        W->>Q: Wait and look again
    else Nothing was accepted
        W->>N: Send the settlement again
        alt Settled
            W->>R: Finish the payment, status settled
            R->>U: Confirmation message
        else Failed again
            W->>Q: Wait twice as long (30 seconds up to 15 minutes)
        end
    end
    Note over W,Q: After 6 attempts the job is dead and the user is told that nothing was deducted
```

## 4. Reconciliation

The relay's records are compared with the events that the contract wrote on chain.

```mermaid
sequenceDiagram
    autonumber
    participant A as Admin
    participant I as Indexer
    participant P as Soroban RPC
    participant F as Firestore
    participant D as Dashboard

    A->>I: node scripts/run-indexer.js
    I->>P: getEvents in windows of 5000 ledgers
    P-->>I: Contract events
    I->>F: Save each event once, keyed by event id
    I->>F: Read the relay records with status settled
    I->>I: Match by transaction hash, then compare amount, recipient and sender
    I->>F: Save one status per row and the run summary
    A->>D: Open /reconciliation.html
    D->>F: GET /api/admin/reconciliation (admin key)
    F-->>D: Latest run and every flagged row
    Note over D: Statuses: matched, mismatch, missing on chain, orphan chain event, status mismatch, not checked
```

## 5. Key rotation

An account owner can replace the signing key that the contract trusts, without creating a new account. This is the flow of the Testnet demo on 2026-12-11, where a script called the contract directly.

```mermaid
sequenceDiagram
    autonumber
    participant O as Account owner (demo script)
    participant C as Soroban contract

    O->>C: register_key (first public key)
    O->>C: settle_signed signed with the first key
    C-->>O: Settled
    O->>C: rotate_key (new public key), authorized by the owner
    O->>C: settle_signed signed with the first key
    C--xO: Refused, the key is no longer the registered one
    O->>C: settle_signed signed with the new key
    C-->>O: Settled
    O->>C: revoke_key
    O->>C: settle_signed signed with the removed key
    C--xO: Refused, no key is registered
    Note over C: Used nonces stay used after a rotation, so old messages cannot be replayed
```

The Testnet run is described in [`negative-paths.md`](negative-paths.md). The rotation transaction is [`5c0ccc81…3ee6`](https://stellar.expert/explorer/testnet/tx/5c0ccc81c88ecc4898c527522e28630f8532a86829ac03966e13e887c5323ee6).
