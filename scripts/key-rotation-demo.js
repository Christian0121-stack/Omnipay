const StellarSdk = require('stellar-sdk');
const { createSettlement } = require('../Settlement');
const { buildSignedPayloadV2 } = require('../Signature');

const RPC_URL = process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';
const PASSPHRASE = StellarSdk.Networks.TESTNET;
const CONTRACT = process.env.SOROBAN_V2_CONTRACT_ID || 'CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM';
const EXPLORER = 'https://stellar.expert/explorer/testnet/tx/';
const AMOUNT = '1.0000000';

const rpc = new StellarSdk.rpc.Server(RPC_URL);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fund(publicKey) {
  const response = await fetch(`https://friendbot.stellar.org/?addr=${publicKey}`);
  if (!response.ok) throw new Error(`friendbot failed (${response.status})`);
}

async function waitForAccount(publicKey) {
  for (let i = 0; i < 20; i += 1) {
    try {
      await rpc.getAccount(publicKey);
      return;
    } catch (err) {
      await sleep(1000);
    }
  }
  throw new Error(`account ${publicKey} not found`);
}

function settlementFor(keypair) {
  return createSettlement({
    StellarSdk,
    getServer: () => rpc,
    contractId: CONTRACT,
    networkPassphrase: PASSPHRASE,
    getSigner: () => keypair,
    delay: sleep,
    pollAttempts: 30,
    pollIntervalMs: 1000,
  });
}

async function attempt(label, fn) {
  try {
    const hash = await fn();
    console.log(`  ${label}: accepted ${hash}`);
    console.log(`    ${EXPLORER}${hash}`);
    return { ok: true, hash };
  } catch (err) {
    console.log(`  ${label}: rejected (${err.code || err.message})`);
    return { ok: false, code: err.code || err.message };
  }
}

async function main() {
  const account = StellarSdk.Keypair.random();
  const stranger = StellarSdk.Keypair.random();
  const recipient = StellarSdk.Keypair.random();
  const oldKey = StellarSdk.Keypair.random();
  const newKey = StellarSdk.Keypair.random();
  const token = StellarSdk.Asset.native().contractId(PASSPHRASE);
  const stamp = Date.now().toString(36);

  console.log('Contract:', CONTRACT);
  console.log('Account:', account.publicKey());
  console.log('Account without a key:', stranger.publicKey());
  console.log('Old signing key:', oldKey.publicKey());
  console.log('New signing key:', newKey.publicKey());

  await Promise.all([fund(account.publicKey()), fund(stranger.publicKey()), fund(recipient.publicKey())]);
  await Promise.all([account, stranger, recipient].map((k) => waitForAccount(k.publicKey())));

  const mine = settlementFor(account);
  const theirs = settlementFor(stranger);

  const send = (settlement, from, signer, requestId, nonce, { expiresAt, amount = AMOUNT } = {}) => {
    const expires = expiresAt || Math.floor(Date.now() / 1000) + 300;
    const payload = buildSignedPayloadV2({
      networkPassphrase: PASSPHRASE,
      contractId: CONTRACT,
      requestId,
      from: from.publicKey(),
      to: recipient.publicKey(),
      token,
      amount,
      nonce,
      expiresAt: expires,
    });
    return async () => (await settlement.settleSignedDetailed({
      requestId,
      from: from.publicKey(),
      to: recipient.publicKey(),
      amount,
      nonce,
      expiresAt: expires,
      signature: Buffer.from(signer.sign(payload)),
    })).hash;
  };

  console.log('\n1. Rotate before any key is registered (should be rejected)');
  await attempt('rotate_key', async () => (await mine.rotateKeyDetailed({ account: account.publicKey(), publicKey: newKey.publicKey() })).hash);

  console.log('\n2. Register the old signing key');
  await attempt('register_key', async () => (await mine.registerKeyDetailed({ account: account.publicKey(), publicKey: oldKey.publicKey() })).hash);
  console.log('  key on-chain:', await mine.getRegisteredKey({ account: account.publicKey() }));

  console.log('\n3. Rotate to the same key (should be rejected)');
  await attempt('rotate_key', async () => (await mine.rotateKeyDetailed({ account: account.publicKey(), publicKey: oldKey.publicKey() })).hash);

  console.log('\n4. Signed settlement with the old key (should succeed)');
  await attempt('settle_signed', send(mine, account, oldKey, `rot-${stamp}-0001`, 1));

  console.log('\n5. Rotate to the new key (should succeed)');
  const rotated = await attempt('rotate_key', async () => (await mine.rotateKeyDetailed({ account: account.publicKey(), publicKey: newKey.publicKey() })).hash);
  console.log('  key on-chain:', await mine.getRegisteredKey({ account: account.publicKey() }));

  console.log('\n6. Signed settlement with the OLD key after rotation (should be rejected)');
  await attempt('old key', send(mine, account, oldKey, `rot-${stamp}-0002`, 2));

  console.log('\n7. Signed settlement with the NEW key (should succeed)');
  await attempt('new key', send(mine, account, newKey, `rot-${stamp}-0003`, 3));

  console.log('\n8. Expired signature (should be rejected)');
  await attempt('expired', send(mine, account, newKey, `rot-${stamp}-0004`, 4, { expiresAt: Math.floor(Date.now() / 1000) - 60 }));

  console.log('\n9. Account that never registered a key (should be rejected)');
  await attempt('unregistered', send(theirs, stranger, stranger, `rot-${stamp}-0005`, 1));

  console.log('\n10. Revoke the key, then try a signed settlement (should be rejected)');
  await attempt('revoke_key', async () => (await mine.revokeKeyDetailed({ account: account.publicKey() })).hash);
  console.log('  key on-chain:', await mine.getRegisteredKey({ account: account.publicKey() }));
  await attempt('revoked key', send(mine, account, newKey, `rot-${stamp}-0006`, 5));

  if (!rotated.ok) process.exitCode = 1;
  console.log('\nDone. Copy the register_key, rotate_key, revoke_key and settle_signed links above into the evidence.');
  console.log('A rejected call stops at simulation, so it has no hash; the output above is its evidence.');
}

main().catch((err) => {
  console.error('Demo failed:', err.code || err.message);
  process.exit(1);
});
