#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    Address, Env, String,
};

struct Ctx {
    env: Env,
    contract_id: Address,
    client: SettlementContractClient<'static>,
    admin: Address,
    from: Address,
    to: Address,
    token: Address,
}

fn setup() -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(SettlementContract, ());
    let client = SettlementContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let from = Address::generate(&env);
    let to = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token = sac.address();
    StellarAssetClient::new(&env, &token).mint(&from, &10_000_000_000);
    client.initialize(&admin);
    Ctx {
        env,
        contract_id,
        client,
        admin,
        from,
        to,
        token,
    }
}

/// A contract deployed as v2 has no storage version entry.
fn as_upgraded_from_v2(c: &Ctx) {
    c.env.as_contract(&c.contract_id, || {
        c.env.storage().instance().remove(&DataKey::StorageVersion);
    });
}

#[test]
fn a_fresh_v3_contract_starts_at_storage_version_three() {
    let c = setup();
    assert_eq!(c.client.storage_version(), 3);
}

#[test]
fn an_upgraded_v2_contract_reads_storage_version_two() {
    let c = setup();
    as_upgraded_from_v2(&c);
    assert_eq!(c.client.storage_version(), 2);
}

#[test]
fn migrate_moves_storage_version_to_three() {
    let c = setup();
    as_upgraded_from_v2(&c);
    c.client.migrate(&c.admin);
    assert_eq!(c.client.storage_version(), 3);
}

#[test]
fn migrate_runs_only_once() {
    let c = setup();
    as_upgraded_from_v2(&c);
    c.client.migrate(&c.admin);
    assert_eq!(
        c.client.try_migrate(&c.admin),
        Err(Ok(Error::AlreadyMigrated))
    );
}

#[test]
fn migrate_on_a_fresh_v3_contract_is_rejected() {
    let c = setup();
    assert_eq!(
        c.client.try_migrate(&c.admin),
        Err(Ok(Error::AlreadyMigrated))
    );
}

#[test]
fn migrate_requires_the_admin() {
    let c = setup();
    as_upgraded_from_v2(&c);
    let stranger = Address::generate(&c.env);
    assert_eq!(c.client.try_migrate(&stranger), Err(Ok(Error::NotAdmin)));
    assert_eq!(c.client.storage_version(), 2);
}

#[test]
fn migrate_keeps_settlements_and_configuration() {
    let c = setup();
    c.client.set_cap(&c.admin, &5_000_000);
    c.client.settle(
        &String::from_str(&c.env, "before-1"),
        &c.from,
        &c.to,
        &c.token,
        &1_000,
    );
    as_upgraded_from_v2(&c);
    c.client.migrate(&c.admin);

    let record = c.client.get(&String::from_str(&c.env, "before-1")).unwrap();
    assert_eq!(record.amount, 1_000);
    assert!(c.client.is_settled(&String::from_str(&c.env, "before-1")));
    let config = c.client.config();
    assert_eq!(config.admin, c.admin);
    assert!(!config.paused);
    assert_eq!(config.cap, 5_000_000);
    assert_eq!(TokenClient::new(&c.env, &c.token).balance(&c.to), 1_000);
}

#[test]
fn plain_settle_keeps_working_after_migrate() {
    let c = setup();
    as_upgraded_from_v2(&c);
    c.client.migrate(&c.admin);
    c.client.settle(
        &String::from_str(&c.env, "after-1"),
        &c.from,
        &c.to,
        &c.token,
        &2_000,
    );
    assert_eq!(TokenClient::new(&c.env, &c.token).balance(&c.to), 2_000);
}
