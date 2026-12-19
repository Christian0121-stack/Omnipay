#![cfg(test)]

extern crate std;

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env, String,
};

const START: i128 = 10_000_000_000;
const NOW: u64 = 1_800_000_000;

struct Ctx {
    env: Env,
    client: SettlementContractClient<'static>,
    admin: Address,
    from: Address,
    to: Address,
    token: Address,
    key: SigningKey,
}

impl Ctx {
    fn tok(&self) -> TokenClient<'_> {
        TokenClient::new(&self.env, &self.token)
    }
    fn id(&self, s: &str) -> String {
        String::from_str(&self.env, s)
    }
    fn public(&self, key: &SigningKey) -> BytesN<32> {
        BytesN::from_array(&self.env, &key.verifying_key().to_bytes())
    }
    fn register(&self) {
        self.client
            .register_key(&self.from, &self.public(&self.key));
    }
    fn payload(&self, req: &str, amount: i128, nonce: u64, expires_at: u64) -> Bytes {
        self.client.payload(
            &self.id(req),
            &self.from,
            &self.to,
            &self.token,
            &amount,
            &nonce,
            &expires_at,
        )
    }
    fn sign_with(&self, key: &SigningKey, message: &Bytes) -> BytesN<64> {
        let mut buffer = std::vec![0u8; message.len() as usize];
        message.copy_into_slice(&mut buffer);
        BytesN::from_array(&self.env, &key.sign(&buffer).to_bytes())
    }
    fn sign(&self, req: &str, amount: i128, nonce: u64, expires_at: u64) -> BytesN<64> {
        self.sign_with(&self.key, &self.payload(req, amount, nonce, expires_at))
    }
    fn settle_signed(
        &self,
        req: &str,
        amount: i128,
        nonce: u64,
        expires_at: u64,
        signature: &BytesN<64>,
    ) -> Result<(), Result<Error, soroban_sdk::InvokeError>> {
        match self.client.try_settle_signed(
            &self.id(req),
            &self.from,
            &self.to,
            &self.token,
            &amount,
            &nonce,
            &expires_at,
            signature,
        ) {
            Ok(Ok(())) => Ok(()),
            Ok(Err(_)) => unreachable!(),
            Err(e) => Err(e),
        }
    }
}

fn setup() -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = NOW);
    let contract_id = env.register(SettlementContract, ());
    let client = SettlementContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let from = Address::generate(&env);
    let to = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token = sac.address();
    StellarAssetClient::new(&env, &token).mint(&from, &START);
    client.initialize(&admin);
    Ctx {
        env,
        client,
        admin,
        from,
        to,
        token,
        key: SigningKey::from_bytes(&[7u8; 32]),
    }
}

fn ready() -> Ctx {
    let c = setup();
    c.register();
    c
}

fn expiry() -> u64 {
    NOW + 600
}

// ---------- key registry ----------

#[test]
fn register_key_stores_the_key() {
    let c = setup();
    assert_eq!(c.client.get_key(&c.from), None);
    c.register();
    assert_eq!(c.client.get_key(&c.from), Some(c.public(&c.key)));
}

#[test]
fn register_key_replaces_the_old_key() {
    let c = ready();
    let other = SigningKey::from_bytes(&[9u8; 32]);
    c.client.register_key(&c.from, &c.public(&other));
    assert_eq!(c.client.get_key(&c.from), Some(c.public(&other)));
    let old_signature = c.sign("rot-1", 1_000, 1, expiry());
    assert!(c
        .settle_signed("rot-1", 1_000, 1, expiry(), &old_signature)
        .is_err());
    let new_signature = c.sign_with(&other, &c.payload("rot-1", 1_000, 1, expiry()));
    assert!(c
        .settle_signed("rot-1", 1_000, 1, expiry(), &new_signature)
        .is_ok());
}

#[test]
fn revoke_key_returns_the_account_to_plain_settle() {
    let c = ready();
    c.client.revoke_key(&c.from);
    assert_eq!(c.client.get_key(&c.from), None);
    c.client
        .settle(&c.id("plain-1"), &c.from, &c.to, &c.token, &500);
    assert_eq!(c.tok().balance(&c.to), 500);
}

#[test]
fn keys_are_per_account() {
    let c = ready();
    let stranger = Address::generate(&c.env);
    assert_eq!(c.client.get_key(&stranger), None);
}

// ---------- valid signed settlement ----------

#[test]
fn settle_signed_moves_value_and_records() {
    let c = ready();
    let signature = c.sign("sig-1", 1_000_000, 1, expiry());
    assert_eq!(
        c.settle_signed("sig-1", 1_000_000, 1, expiry(), &signature),
        Ok(())
    );
    assert_eq!(c.tok().balance(&c.from), START - 1_000_000);
    assert_eq!(c.tok().balance(&c.to), 1_000_000);
    assert!(c.client.is_settled(&c.id("sig-1")));
    let record = c.client.get(&c.id("sig-1")).unwrap();
    assert_eq!(record.from, c.from);
    assert_eq!(record.to, c.to);
    assert_eq!(record.amount, 1_000_000);
}

#[test]
fn settle_signed_consumes_the_nonce() {
    let c = ready();
    assert!(!c.client.is_nonce_used(&c.from, &42));
    let signature = c.sign("sig-2", 500, 42, expiry());
    assert_eq!(
        c.settle_signed("sig-2", 500, 42, expiry(), &signature),
        Ok(())
    );
    assert!(c.client.is_nonce_used(&c.from, &42));
}

#[test]
fn payload_starts_with_the_domain_and_is_stable() {
    let c = ready();
    let first = c.payload("sig-3", 500, 1, expiry());
    let second = c.payload("sig-3", 500, 1, expiry());
    assert_eq!(first, second);
    let mut head = [0u8; 10];
    first.slice(0..10).copy_into_slice(&mut head);
    assert_eq!(&head, b"OMNIPAY-v2");
}

#[test]
fn payload_changes_when_any_field_changes() {
    let c = ready();
    let base = c.payload("sig-4", 500, 1, expiry());
    assert_ne!(base, c.payload("sig-5", 500, 1, expiry()));
    assert_ne!(base, c.payload("sig-4", 501, 1, expiry()));
    assert_ne!(base, c.payload("sig-4", 500, 2, expiry()));
    assert_ne!(base, c.payload("sig-4", 500, 1, expiry() + 1));
}

// ---------- rejected signatures ----------

#[test]
fn wrong_key_signature_is_rejected_and_nothing_moves() {
    let c = ready();
    let stranger = SigningKey::from_bytes(&[3u8; 32]);
    let signature = c.sign_with(&stranger, &c.payload("bad-1", 1_000, 1, expiry()));
    assert!(c
        .settle_signed("bad-1", 1_000, 1, expiry(), &signature)
        .is_err());
    assert_eq!(c.tok().balance(&c.to), 0);
    assert!(!c.client.is_settled(&c.id("bad-1")));
    assert!(!c.client.is_nonce_used(&c.from, &1));
}

#[test]
fn tampered_amount_is_rejected() {
    let c = ready();
    let signature = c.sign("bad-2", 1_000, 1, expiry());
    assert!(c
        .settle_signed("bad-2", 9_000, 1, expiry(), &signature)
        .is_err());
    assert_eq!(c.tok().balance(&c.to), 0);
}

#[test]
fn tampered_recipient_is_rejected() {
    let c = ready();
    let signature = c.sign("bad-3", 1_000, 1, expiry());
    let thief = Address::generate(&c.env);
    let result = c.client.try_settle_signed(
        &c.id("bad-3"),
        &c.from,
        &thief,
        &c.token,
        &1_000,
        &1,
        &expiry(),
        &signature,
    );
    assert!(result.is_err());
    assert_eq!(c.tok().balance(&thief), 0);
}

#[test]
fn tampered_request_id_is_rejected() {
    let c = ready();
    let signature = c.sign("bad-4", 1_000, 1, expiry());
    assert!(c
        .settle_signed("bad-4-other", 1_000, 1, expiry(), &signature)
        .is_err());
}

#[test]
fn tampered_nonce_is_rejected() {
    let c = ready();
    let signature = c.sign("bad-5", 1_000, 1, expiry());
    assert!(c
        .settle_signed("bad-5", 1_000, 2, expiry(), &signature)
        .is_err());
}

#[test]
fn tampered_expiry_is_rejected() {
    let c = ready();
    let signature = c.sign("bad-6", 1_000, 1, expiry());
    assert!(c
        .settle_signed("bad-6", 1_000, 1, expiry() + 60, &signature)
        .is_err());
}

#[test]
fn signature_for_another_contract_is_rejected() {
    let c = ready();
    let other_id = c.env.register(SettlementContract, ());
    let other = SettlementContractClient::new(&c.env, &other_id);
    other.initialize(&c.admin);
    let foreign = other.payload(
        &c.id("bad-7"),
        &c.from,
        &c.to,
        &c.token,
        &1_000,
        &1,
        &expiry(),
    );
    let signature = c.sign_with(&c.key, &foreign);
    assert!(c
        .settle_signed("bad-7", 1_000, 1, expiry(), &signature)
        .is_err());
    assert_eq!(c.tok().balance(&c.to), 0);
}

// ---------- replay protection ----------

#[test]
fn replaying_a_settled_request_is_rejected() {
    let c = ready();
    let signature = c.sign("rep-1", 500, 1, expiry());
    assert_eq!(
        c.settle_signed("rep-1", 500, 1, expiry(), &signature),
        Ok(())
    );
    assert_eq!(
        c.settle_signed("rep-1", 500, 1, expiry(), &signature),
        Err(Ok(Error::AlreadyRecorded))
    );
    assert_eq!(c.tok().balance(&c.to), 500);
}

#[test]
fn reusing_a_nonce_with_a_new_request_is_rejected() {
    let c = ready();
    let first = c.sign("rep-2", 500, 7, expiry());
    assert_eq!(c.settle_signed("rep-2", 500, 7, expiry(), &first), Ok(()));
    let second = c.sign("rep-3", 500, 7, expiry());
    assert_eq!(
        c.settle_signed("rep-3", 500, 7, expiry(), &second),
        Err(Ok(Error::NonceUsed))
    );
    assert_eq!(c.tok().balance(&c.to), 500);
}

#[test]
fn different_nonces_work_for_different_requests() {
    let c = ready();
    let first = c.sign("rep-4", 500, 1, expiry());
    let second = c.sign("rep-5", 700, 2, expiry());
    assert_eq!(c.settle_signed("rep-4", 500, 1, expiry(), &first), Ok(()));
    assert_eq!(c.settle_signed("rep-5", 700, 2, expiry(), &second), Ok(()));
    assert_eq!(c.tok().balance(&c.to), 1_200);
}

// ---------- expiry ----------

#[test]
fn expired_signature_is_rejected() {
    let c = ready();
    let signature = c.sign("exp-1", 500, 1, NOW - 1);
    assert_eq!(
        c.settle_signed("exp-1", 500, 1, NOW - 1, &signature),
        Err(Ok(Error::SignatureExpired))
    );
    assert_eq!(c.tok().balance(&c.to), 0);
}

#[test]
fn signature_expiring_exactly_now_is_accepted() {
    let c = ready();
    let signature = c.sign("exp-2", 500, 1, NOW);
    assert_eq!(c.settle_signed("exp-2", 500, 1, NOW, &signature), Ok(()));
}

#[test]
fn signature_expires_as_time_passes() {
    let c = ready();
    let signature = c.sign("exp-3", 500, 1, expiry());
    c.env.ledger().with_mut(|l| l.timestamp = expiry() + 1);
    assert_eq!(
        c.settle_signed("exp-3", 500, 1, expiry(), &signature),
        Err(Ok(Error::SignatureExpired))
    );
}

#[test]
fn expiry_too_far_in_the_future_is_rejected() {
    let c = ready();
    let far = NOW + MAX_SIGNATURE_VALIDITY_SECS + 1;
    let signature = c.sign("exp-4", 500, 1, far);
    assert_eq!(
        c.settle_signed("exp-4", 500, 1, far, &signature),
        Err(Ok(Error::ExpiryTooFar))
    );
}

#[test]
fn expiry_at_the_maximum_is_accepted() {
    let c = ready();
    let limit = NOW + MAX_SIGNATURE_VALIDITY_SECS;
    let signature = c.sign("exp-5", 500, 1, limit);
    assert_eq!(c.settle_signed("exp-5", 500, 1, limit, &signature), Ok(()));
}

// ---------- registry rules ----------

#[test]
fn settle_signed_without_a_registered_key_is_rejected() {
    let c = setup();
    let signature = c.sign("key-1", 500, 1, expiry());
    assert_eq!(
        c.settle_signed("key-1", 500, 1, expiry(), &signature),
        Err(Ok(Error::KeyNotRegistered))
    );
}

#[test]
fn plain_settle_is_blocked_once_a_key_is_registered() {
    let c = ready();
    assert_eq!(
        c.client
            .try_settle(&c.id("key-2"), &c.from, &c.to, &c.token, &500),
        Err(Ok(Error::SignatureRequired))
    );
    assert_eq!(c.tok().balance(&c.to), 0);
    assert!(!c.client.is_settled(&c.id("key-2")));
}

#[test]
fn plain_settle_still_works_for_accounts_without_a_key() {
    let c = setup();
    c.client
        .settle(&c.id("key-3"), &c.from, &c.to, &c.token, &500);
    assert_eq!(c.tok().balance(&c.to), 500);
}

#[test]
fn another_accounts_key_does_not_block_plain_settle() {
    let c = setup();
    let other = Address::generate(&c.env);
    c.client.register_key(&other, &c.public(&c.key));
    c.client
        .settle(&c.id("key-4"), &c.from, &c.to, &c.token, &500);
    assert_eq!(c.tok().balance(&c.to), 500);
}

#[test]
fn signed_settlement_cannot_use_another_accounts_key() {
    let c = setup();
    let attacker_key = SigningKey::from_bytes(&[5u8; 32]);
    let attacker = Address::generate(&c.env);
    c.client.register_key(&attacker, &c.public(&attacker_key));
    c.register();
    let signature = c.sign_with(&attacker_key, &c.payload("key-5", 500, 1, expiry()));
    assert!(c
        .settle_signed("key-5", 500, 1, expiry(), &signature)
        .is_err());
    assert_eq!(c.tok().balance(&c.to), 0);
}

// ---------- shared contract rules ----------

#[test]
fn settle_signed_respects_pause() {
    let c = ready();
    c.client.pause(&c.admin);
    let signature = c.sign("rule-1", 500, 1, expiry());
    assert_eq!(
        c.settle_signed("rule-1", 500, 1, expiry(), &signature),
        Err(Ok(Error::Paused))
    );
    c.client.unpause(&c.admin);
    assert_eq!(
        c.settle_signed("rule-1", 500, 1, expiry(), &signature),
        Ok(())
    );
}

#[test]
fn settle_signed_respects_the_cap() {
    let c = ready();
    c.client.set_cap(&c.admin, &1_000);
    let signature = c.sign("rule-2", 1_001, 1, expiry());
    assert_eq!(
        c.settle_signed("rule-2", 1_001, 1, expiry(), &signature),
        Err(Ok(Error::OverCap))
    );
}

#[test]
fn settle_signed_rejects_non_positive_amounts() {
    let c = ready();
    let signature = c.sign("rule-3", 0, 1, expiry());
    assert_eq!(
        c.settle_signed("rule-3", 0, 1, expiry(), &signature),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
fn settle_signed_rejects_self_send() {
    let c = ready();
    let signature = c.sign_with(
        &c.key,
        &c.client.payload(
            &c.id("rule-4"),
            &c.from,
            &c.from,
            &c.token,
            &500,
            &1,
            &expiry(),
        ),
    );
    let result = c.client.try_settle_signed(
        &c.id("rule-4"),
        &c.from,
        &c.from,
        &c.token,
        &500,
        &1,
        &expiry(),
        &signature,
    );
    assert_eq!(result, Err(Ok(Error::SameParty)));
}

#[test]
fn a_failed_transfer_reverts_the_nonce_and_the_record() {
    let c = ready();
    let amount = START + 1;
    let signature = c.sign("rule-5", amount, 1, expiry());
    assert!(c
        .settle_signed("rule-5", amount, 1, expiry(), &signature)
        .is_err());
    assert!(!c.client.is_settled(&c.id("rule-5")));
    assert!(!c.client.is_nonce_used(&c.from, &1));
}

#[test]
fn version_is_three() {
    let c = setup();
    assert_eq!(c.client.version(), 3);
}

// ---------- shared vector with Signature.js v2 ----------

const VECTOR_NETWORK_ID: &str = "cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472";
const VECTOR_PAYLOAD: &str = "4f4d4e495041592d7632cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd47200000012000000017cc336bf4b3e72bfc0a058b8315cd3f6c9854b5c4bdfff36522e6e51083113b90000000e0000000c7265712d766563746f722d310000001200000000000000008a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c0000001200000000000000008139770ea87d175f56a35466c34c7ecccb8d8a91b4ee37a25df60f5b8fc9b3940000001200000001d7928b72c2703ccfeaf7eb9ff4ef4d504a55a8b979fc9b450ea2c842b4d1ce6100000000000000000000000000bc614e000000000000002a000000006b49d458";

fn from_hex(text: &str) -> std::vec::Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}

#[test]
fn payload_matches_the_signature_js_vector() {
    let env = Env::default();
    let contract_id = Address::from_str(
        &env,
        "CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM",
    );
    env.register_at(&contract_id, SettlementContract, ());
    let network_id: [u8; 32] = from_hex(VECTOR_NETWORK_ID).try_into().unwrap();
    env.ledger().with_mut(|l| l.network_id = network_id);
    let client = SettlementContractClient::new(&env, &contract_id);

    let payload = client.payload(
        &String::from_str(&env, "req-vector-1"),
        &Address::from_str(
            &env,
            "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR",
        ),
        &Address::from_str(
            &env,
            "GCATS5YOVB6ROX2WUNKGNQ2MP3GMXDMKSG2O4N5CLX3A6W4PZGZZI55U",
        ),
        &Address::from_str(
            &env,
            "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
        ),
        &12_345_678,
        &42,
        &1_800_000_600,
    );

    let mut actual = std::vec![0u8; payload.len() as usize];
    payload.copy_into_slice(&mut actual);
    assert_eq!(actual, from_hex(VECTOR_PAYLOAD));
}
