#![no_std]
#![allow(clippy::too_many_arguments)]
//! OmniPay settlement contract v3 (Stellar Testnet).
//!
//! v2 moves the value itself through the Stellar Asset Contract (SAC) and writes the
//! settlement record in the SAME transaction.
//! v3 adds an on-chain key registry and `settle_signed`: the contract verifies, with
//! `ed25519_verify`, that the registered key of the sender signed this exact payment
//! (recipient, token, amount, Request ID, nonce and expiry), and stores the nonce so the
//! same signature can never be used twice.
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, xdr::ToXdr, Address,
    Bytes, BytesN, Env, String,
};

const LEDGERS_PER_DAY: u32 = 17_280;
const RECORD_TTL_THRESHOLD: u32 = 7 * LEDGERS_PER_DAY;
const RECORD_TTL_EXTEND_TO: u32 = 30 * LEDGERS_PER_DAY;
const INSTANCE_TTL_THRESHOLD: u32 = 7 * LEDGERS_PER_DAY;
const INSTANCE_TTL_EXTEND_TO: u32 = 30 * LEDGERS_PER_DAY;
const KEY_TTL_THRESHOLD: u32 = 30 * LEDGERS_PER_DAY;
const KEY_TTL_EXTEND_TO: u32 = 90 * LEDGERS_PER_DAY;

pub const CONTRACT_VERSION: u32 = 3;

/// Layout version of the stored data. A v2 contract has no entry, which reads as 2.
pub const STORAGE_VERSION: u32 = 3;

/// A signed payment is valid for at most this many seconds after it is submitted.
pub const MAX_SIGNATURE_VALIDITY_SECS: u64 = 86_400;

const SIGNED_DOMAIN: &[u8] = b"OMNIPAY-v2";

/// Error codes. Numbers 1-8 are unchanged from v2 (the Relay matches on #2).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    AlreadyRecorded = 2,
    SameParty = 3,
    Paused = 4,
    OverCap = 5,
    NotAdmin = 6,
    NotInitialized = 7,
    AlreadyInitialized = 8,
    KeyNotRegistered = 9,
    SignatureRequired = 10,
    SignatureExpired = 11,
    ExpiryTooFar = 12,
    NonceUsed = 13,
    AlreadyMigrated = 14,
    KeyUnchanged = 15,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Settlement {
    pub from: Address,
    pub to: Address,
    pub token: Address,
    pub amount: i128,
    pub recorded_at: u64,
}

/// Public configuration returned by `config()`. A cap of 0 means "no cap".
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub paused: bool,
    pub cap: i128,
}

/// Data payload of the `settled` event (topics: "settled", from, to).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SettledEvent {
    pub request_id: String,
    pub token: Address,
    pub amount: i128,
}

#[contracttype]
pub enum DataKey {
    Admin,
    Paused,
    Cap,
    Settlement(String),
    Key(Address),
    Nonce(Address, u64),
    StorageVersion,
}

#[contract]
pub struct SettlementContract;

fn admin_of(env: &Env) -> Result<Address, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Admin)
        .ok_or(Error::NotInitialized)
}

/// The caller must authorize AND be the stored admin.
fn require_admin(env: &Env, caller: &Address) -> Result<(), Error> {
    caller.require_auth();
    if *caller != admin_of(env)? {
        return Err(Error::NotAdmin);
    }
    Ok(())
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

fn stored_storage_version(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&DataKey::StorageVersion)
        .unwrap_or(2)
}

fn registered_key(env: &Env, account: &Address) -> Option<BytesN<32>> {
    env.storage()
        .persistent()
        .get(&DataKey::Key(account.clone()))
}

/// Checks shared by `settle` and `settle_signed`, in the same order as v2.
fn check_settlement(
    env: &Env,
    request_id: &String,
    from: &Address,
    to: &Address,
    amount: i128,
) -> Result<(), Error> {
    if !env.storage().instance().has(&DataKey::Admin) {
        return Err(Error::NotInitialized);
    }
    let paused: bool = env
        .storage()
        .instance()
        .get(&DataKey::Paused)
        .unwrap_or(false);
    if paused {
        return Err(Error::Paused);
    }
    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }
    if from == to {
        return Err(Error::SameParty);
    }
    let cap: i128 = env.storage().instance().get(&DataKey::Cap).unwrap_or(0);
    if cap > 0 && amount > cap {
        return Err(Error::OverCap);
    }
    if env
        .storage()
        .persistent()
        .has(&DataKey::Settlement(request_id.clone()))
    {
        return Err(Error::AlreadyRecorded);
    }
    Ok(())
}

/// Record first, then move the value. A failed transfer reverts the whole tx,
/// including this record.
fn record_and_transfer(
    env: &Env,
    request_id: String,
    from: Address,
    to: Address,
    token: Address,
    amount: i128,
) {
    let key = DataKey::Settlement(request_id.clone());
    let record = Settlement {
        from: from.clone(),
        to: to.clone(),
        token: token.clone(),
        amount,
        recorded_at: env.ledger().timestamp(),
    };
    env.storage().persistent().set(&key, &record);
    env.storage()
        .persistent()
        .extend_ttl(&key, RECORD_TTL_THRESHOLD, RECORD_TTL_EXTEND_TO);

    token::Client::new(env, &token).transfer(&from, &to, &amount);

    bump_instance(env);
    env.events().publish(
        (symbol_short!("settled"), from, to),
        SettledEvent {
            request_id,
            token,
            amount,
        },
    );
}

/// The exact bytes the sender signs:
/// "OMNIPAY-v2" | network id | contract | request id | from | to | token | amount | nonce | expires_at
/// Addresses and the request id are their XDR (ScVal) encodings; amount is i128 big-endian,
/// nonce and expires_at are u64 big-endian.
fn signed_message(
    env: &Env,
    request_id: &String,
    from: &Address,
    to: &Address,
    token: &Address,
    amount: i128,
    nonce: u64,
    expires_at: u64,
) -> Bytes {
    let mut message = Bytes::from_slice(env, SIGNED_DOMAIN);
    message.append(&Bytes::from(env.ledger().network_id()));
    message.append(&env.current_contract_address().to_xdr(env));
    message.append(&request_id.clone().to_xdr(env));
    message.append(&from.clone().to_xdr(env));
    message.append(&to.clone().to_xdr(env));
    message.append(&token.clone().to_xdr(env));
    message.extend_from_array(&amount.to_be_bytes());
    message.extend_from_array(&nonce.to_be_bytes());
    message.extend_from_array(&expires_at.to_be_bytes());
    message
}

#[contractimpl]
impl SettlementContract {
    // ----- setup & admin -------------------------------------------------

    /// One-time setup. Sets the admin; starts unpaused with no cap.
    pub fn initialize(env: Env, admin: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(Error::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Paused, &false);
        env.storage().instance().set(&DataKey::Cap, &0i128);
        env.storage()
            .instance()
            .set(&DataKey::StorageVersion, &STORAGE_VERSION);
        bump_instance(&env);
        env.events().publish((symbol_short!("init"),), admin);
        Ok(())
    }

    pub fn pause(env: Env, caller: Address) -> Result<(), Error> {
        require_admin(&env, &caller)?;
        env.storage().instance().set(&DataKey::Paused, &true);
        bump_instance(&env);
        env.events().publish((symbol_short!("paused"),), caller);
        Ok(())
    }

    pub fn unpause(env: Env, caller: Address) -> Result<(), Error> {
        require_admin(&env, &caller)?;
        env.storage().instance().set(&DataKey::Paused, &false);
        bump_instance(&env);
        env.events().publish((symbol_short!("unpaused"),), caller);
        Ok(())
    }

    /// Per-transaction cap in stroops. 0 disables the cap.
    pub fn set_cap(env: Env, caller: Address, cap: i128) -> Result<(), Error> {
        require_admin(&env, &caller)?;
        if cap < 0 {
            return Err(Error::InvalidAmount);
        }
        env.storage().instance().set(&DataKey::Cap, &cap);
        bump_instance(&env);
        env.events().publish((symbol_short!("cap_set"),), cap);
        Ok(())
    }

    pub fn set_admin(env: Env, caller: Address, new_admin: Address) -> Result<(), Error> {
        require_admin(&env, &caller)?;
        env.storage().instance().set(&DataKey::Admin, &new_admin);
        bump_instance(&env);
        env.events()
            .publish((symbol_short!("admin_set"), caller), new_admin);
        Ok(())
    }

    /// Replace this contract's Wasm in place (same contract ID). Admin only.
    pub fn upgrade(env: Env, caller: Address, new_wasm_hash: BytesN<32>) -> Result<(), Error> {
        require_admin(&env, &caller)?;
        env.deployer()
            .update_current_contract_wasm(new_wasm_hash.clone());
        env.events()
            .publish((symbol_short!("upgraded"),), new_wasm_hash);
        Ok(())
    }

    /// Run once, by the admin, right after upgrading a v2 contract to this Wasm.
    /// Existing settlements, the admin, the pause flag and the cap are left untouched.
    pub fn migrate(env: Env, caller: Address) -> Result<(), Error> {
        require_admin(&env, &caller)?;
        let from = stored_storage_version(&env);
        if from >= STORAGE_VERSION {
            return Err(Error::AlreadyMigrated);
        }
        env.storage()
            .instance()
            .set(&DataKey::StorageVersion, &STORAGE_VERSION);
        bump_instance(&env);
        env.events()
            .publish((symbol_short!("migrated"),), (from, STORAGE_VERSION));
        Ok(())
    }

    // ----- key registry --------------------------------------------------

    /// Register (or replace) the ed25519 public key whose signatures `settle_signed`
    /// accepts for `account`. Only the account itself can do this.
    pub fn register_key(env: Env, account: Address, public_key: BytesN<32>) {
        account.require_auth();
        let key = DataKey::Key(account.clone());
        env.storage().persistent().set(&key, &public_key);
        env.storage()
            .persistent()
            .extend_ttl(&key, KEY_TTL_THRESHOLD, KEY_TTL_EXTEND_TO);
        env.events()
            .publish((symbol_short!("key_set"), account), public_key);
    }

    /// Replace the registered key of `account` with `new_public_key`. Only the account
    /// itself can do this, it needs an active key to replace, and the new key must differ.
    /// The old key stops working at once; used nonces stay used.
    pub fn rotate_key(
        env: Env,
        account: Address,
        new_public_key: BytesN<32>,
    ) -> Result<(), Error> {
        account.require_auth();
        let old_key = registered_key(&env, &account).ok_or(Error::KeyNotRegistered)?;
        if old_key == new_public_key {
            return Err(Error::KeyUnchanged);
        }
        let key = DataKey::Key(account.clone());
        env.storage().persistent().set(&key, &new_public_key);
        env.storage()
            .persistent()
            .extend_ttl(&key, KEY_TTL_THRESHOLD, KEY_TTL_EXTEND_TO);
        env.events()
            .publish((symbol_short!("key_rot"), account), (old_key, new_public_key));
        Ok(())
    }

    /// Remove the registered key. The account goes back to plain `settle`.
    pub fn revoke_key(env: Env, account: Address) {
        account.require_auth();
        env.storage()
            .persistent()
            .remove(&DataKey::Key(account.clone()));
        env.events().publish((symbol_short!("key_gone"),), account);
    }

    // ----- settlement ----------------------------------------------------

    /// Atomic settlement: transfer `amount` of `token` from -> to through the SAC and
    /// record the Request ID, all in one transaction. An account that registered a key
    /// must use `settle_signed` instead.
    pub fn settle(
        env: Env,
        request_id: String,
        from: Address,
        to: Address,
        token: Address,
        amount: i128,
    ) -> Result<(), Error> {
        from.require_auth();
        check_settlement(&env, &request_id, &from, &to, amount)?;
        if registered_key(&env, &from).is_some() {
            return Err(Error::SignatureRequired);
        }
        record_and_transfer(&env, request_id, from, to, token, amount);
        Ok(())
    }

    /// Atomic settlement that also verifies, on-chain, that the registered key of `from`
    /// signed this exact payment. The nonce is consumed so a signature works only once,
    /// and `expires_at` (unix seconds) must be in the future and at most
    /// `MAX_SIGNATURE_VALIDITY_SECS` away. A bad signature aborts the transaction.
    pub fn settle_signed(
        env: Env,
        request_id: String,
        from: Address,
        to: Address,
        token: Address,
        amount: i128,
        nonce: u64,
        expires_at: u64,
        signature: BytesN<64>,
    ) -> Result<(), Error> {
        from.require_auth();
        check_settlement(&env, &request_id, &from, &to, amount)?;

        let now = env.ledger().timestamp();
        if expires_at < now {
            return Err(Error::SignatureExpired);
        }
        if expires_at - now > MAX_SIGNATURE_VALIDITY_SECS {
            return Err(Error::ExpiryTooFar);
        }

        let public_key = registered_key(&env, &from).ok_or(Error::KeyNotRegistered)?;
        let nonce_key = DataKey::Nonce(from.clone(), nonce);
        if env.storage().persistent().has(&nonce_key) {
            return Err(Error::NonceUsed);
        }

        let message = signed_message(
            &env,
            &request_id,
            &from,
            &to,
            &token,
            amount,
            nonce,
            expires_at,
        );
        env.crypto()
            .ed25519_verify(&public_key, &message, &signature);

        env.storage().persistent().set(&nonce_key, &true);
        env.storage().persistent().extend_ttl(
            &nonce_key,
            RECORD_TTL_THRESHOLD,
            RECORD_TTL_EXTEND_TO,
        );
        env.storage().persistent().extend_ttl(
            &DataKey::Key(from.clone()),
            KEY_TTL_THRESHOLD,
            KEY_TTL_EXTEND_TO,
        );

        record_and_transfer(&env, request_id, from, to, token, amount);
        Ok(())
    }

    // ----- views ---------------------------------------------------------

    pub fn get(env: Env, request_id: String) -> Option<Settlement> {
        env.storage()
            .persistent()
            .get(&DataKey::Settlement(request_id))
    }

    pub fn is_settled(env: Env, request_id: String) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::Settlement(request_id))
    }

    pub fn get_key(env: Env, account: Address) -> Option<BytesN<32>> {
        registered_key(&env, &account)
    }

    pub fn is_nonce_used(env: Env, from: Address, nonce: u64) -> bool {
        env.storage().persistent().has(&DataKey::Nonce(from, nonce))
    }

    /// The exact bytes `settle_signed` verifies, so a client can build and check its
    /// payload against the contract before signing.
    pub fn payload(
        env: Env,
        request_id: String,
        from: Address,
        to: Address,
        token: Address,
        amount: i128,
        nonce: u64,
        expires_at: u64,
    ) -> Bytes {
        signed_message(
            &env,
            &request_id,
            &from,
            &to,
            &token,
            amount,
            nonce,
            expires_at,
        )
    }

    pub fn config(env: Env) -> Result<Config, Error> {
        Ok(Config {
            admin: admin_of(&env)?,
            paused: env
                .storage()
                .instance()
                .get(&DataKey::Paused)
                .unwrap_or(false),
            cap: env.storage().instance().get(&DataKey::Cap).unwrap_or(0),
        })
    }

    pub fn version(_env: Env) -> u32 {
        CONTRACT_VERSION
    }

    pub fn storage_version(env: Env) -> u32 {
        stored_storage_version(&env)
    }
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_migrate;
#[cfg(test)]
mod test_rotate;
#[cfg(test)]
mod test_signed;
