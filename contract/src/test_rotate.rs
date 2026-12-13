#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _},
    Address, BytesN, Env, FromVal, Symbol,
};

struct Ctx {
    env: Env,
    contract_id: Address,
    client: SettlementContractClient<'static>,
    account: Address,
}

fn setup() -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(SettlementContract, ());
    let client = SettlementContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    client.initialize(&admin);
    let account = Address::generate(&env);
    Ctx { env, contract_id, client, account }
}

fn key(c: &Ctx, byte: u8) -> BytesN<32> {
    BytesN::from_array(&c.env, &[byte; 32])
}

#[test]
fn rotate_replaces_the_registered_key() {
    let c = setup();
    c.client.register_key(&c.account, &key(&c, 1));
    c.client.rotate_key(&c.account, &key(&c, 2));
    assert_eq!(c.client.get_key(&c.account), Some(key(&c, 2)));
}

#[test]
fn rotate_needs_the_owner_authorization() {
    let c = setup();
    c.client.register_key(&c.account, &key(&c, 1));
    c.client.rotate_key(&c.account, &key(&c, 2));
    let auths = c.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, c.account);
}

#[test]
fn rotate_without_a_registered_key_fails() {
    let c = setup();
    assert_eq!(
        c.client.try_rotate_key(&c.account, &key(&c, 2)),
        Err(Ok(Error::KeyNotRegistered))
    );
    assert_eq!(c.client.get_key(&c.account), None);
}

#[test]
fn rotate_after_revoke_fails() {
    let c = setup();
    c.client.register_key(&c.account, &key(&c, 1));
    c.client.revoke_key(&c.account);
    assert_eq!(
        c.client.try_rotate_key(&c.account, &key(&c, 2)),
        Err(Ok(Error::KeyNotRegistered))
    );
    assert_eq!(c.client.get_key(&c.account), None);
}

#[test]
fn rotate_to_the_same_key_fails() {
    let c = setup();
    c.client.register_key(&c.account, &key(&c, 1));
    assert_eq!(
        c.client.try_rotate_key(&c.account, &key(&c, 1)),
        Err(Ok(Error::KeyUnchanged))
    );
    assert_eq!(c.client.get_key(&c.account), Some(key(&c, 1)));
}

#[test]
fn rotate_can_be_repeated() {
    let c = setup();
    c.client.register_key(&c.account, &key(&c, 1));
    c.client.rotate_key(&c.account, &key(&c, 2));
    c.client.rotate_key(&c.account, &key(&c, 3));
    assert_eq!(c.client.get_key(&c.account), Some(key(&c, 3)));
}

#[test]
fn rotate_only_touches_the_given_account() {
    let c = setup();
    let other = Address::generate(&c.env);
    c.client.register_key(&c.account, &key(&c, 1));
    c.client.register_key(&other, &key(&c, 9));
    c.client.rotate_key(&c.account, &key(&c, 2));
    assert_eq!(c.client.get_key(&other), Some(key(&c, 9)));
}

#[test]
fn rotate_keeps_used_nonces_used() {
    let c = setup();
    c.client.register_key(&c.account, &key(&c, 1));
    c.env.as_contract(&c.contract_id, || {
        c.env
            .storage()
            .persistent()
            .set(&DataKey::Nonce(c.account.clone(), 7), &true);
    });
    assert!(c.client.is_nonce_used(&c.account, &7));
    c.client.rotate_key(&c.account, &key(&c, 2));
    assert!(c.client.is_nonce_used(&c.account, &7));
}

#[test]
fn plain_settle_stays_blocked_after_rotation() {
    let c = setup();
    let to = Address::generate(&c.env);
    let token = Address::generate(&c.env);
    c.client.register_key(&c.account, &key(&c, 1));
    c.client.rotate_key(&c.account, &key(&c, 2));
    let id = soroban_sdk::String::from_str(&c.env, "after-rotate");
    assert_eq!(
        c.client.try_settle(&id, &c.account, &to, &token, &100),
        Err(Ok(Error::SignatureRequired))
    );
}

#[test]
fn rotate_emits_key_rot_event_with_old_and_new_key() {
    let c = setup();
    c.client.register_key(&c.account, &key(&c, 1));
    c.client.rotate_key(&c.account, &key(&c, 2));
    let events = c.env.events().all();
    let found = events.iter().any(|(contract, topics, data)| {
        contract == c.client.address
            && topics.len() == 2
            && Symbol::from_val(&c.env, &topics.get(0).unwrap()) == Symbol::new(&c.env, "key_rot")
            && <(BytesN<32>, BytesN<32>)>::from_val(&c.env, &data) == (key(&c, 1), key(&c, 2))
    });
    assert!(found, "key_rot event not found");
}

#[test]
fn key_unchanged_has_code_15_and_older_codes_are_stable() {
    assert_eq!(Error::KeyNotRegistered as u32, 9);
    assert_eq!(Error::AlreadyMigrated as u32, 14);
    assert_eq!(Error::KeyUnchanged as u32, 15);
}
