const StellarSdk = require('stellar-sdk');
const { createSettlement } = require('../Settlement');
const { buildSignedPayloadV2 } = require('../Signature');

const RPC_URL = process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';
const HORIZON_URL = process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org';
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
    return { ok: true, hash };
  } catch (err) {
    console.log(`  ${label}: rejected (${err.code || err.message})`);
    return { ok: false, code: err.code || err.message };
  }
}

async function main() {
  const sender = StellarSdk.Keypair.random();
  const recipient = StellarSdk.Keypair.random();
  console.log('Contract:', CONTRACT);
  console.log('Sender:', sender.publicKey());
  console.log('Recipient:', recipient.publicKey());

  await Promise.all([fund(sender.publicKey()), fund(recipient.publicKey())]);
  await Promise.all([waitForAccount(sender.publicKey()), waitForAccount(recipient.publicKey())]);

  const settlement = settlementFor(sender);
  const token = StellarSdk.Asset.native().contractId(PASSPHRASE);

  console.log('\n1. Register the sender key on-chain');
  const registered = await settlement.registerKeyDetailed({ account: sender.publicKey(), publicKey: sender.publicKey() });
  console.log('  register_key tx:', registered.hash);
  console.log('  ', EXPLORER + registered.hash);
  console.log('  key on-chain:', await settlement.getRegisteredKey({ account: sender.publicKey() }));

  const stamp = Date.now().toString(36);
  const sign = (requestId, nonce, amount = AMOUNT, expiresAt = Math.floor(Date.now() / 1000) + 300) => {
    const payload = buildSignedPayloadV2({
      networkPassphrase: PASSPHRASE,
      contractId: CONTRACT,
      requestId,
      from: sender.publicKey(),
      to: recipient.publicKey(),
      token,
      amount,
      nonce,
      expiresAt,
    });
    return { signature: Buffer.from(sender.sign(payload)), expiresAt };
  };
  const call = (requestId, nonce, amount, signed) => ({
    requestId,
    from: sender.publicKey(),
    to: recipient.publicKey(),
    amount,
    nonce,
    expiresAt: signed.expiresAt,
    signature: signed.signature,
  });

  console.log('\n2. Signed settlement (should succeed)');
  const requestId = `demo-${stamp}-0001`;
  const good = sign(requestId, 1);
  const first = await attempt('settle_signed', async () => (await settlement.settleSignedDetailed(call(requestId, 1, AMOUNT, good))).hash);
  if (first.ok) console.log('  ', EXPLORER + first.hash);

  console.log('\n3. Replay the same nonce with a new request id (should be rejected)');
  const replayId = `demo-${stamp}-0002`;
  await attempt('replayed nonce', async () => (await settlement.settleSignedDetailed(call(replayId, 1, AMOUNT, sign(replayId, 1)))).hash);

  console.log('\n4. Change the amount after signing (should be rejected)');
  const tamperId = `demo-${stamp}-0003`;
  await attempt('tampered amount', async () => (await settlement.settleSignedDetailed(call(tamperId, 2, '5.0000000', sign(tamperId, 2)))).hash);

  console.log('\n5. Plain settle without a signature (should be rejected)');
  const plainId = `demo-${stamp}-0004`;
  await attempt('unsigned settle', async () => (await settlement.settleAtomicDetailed({ requestId: plainId, from: sender.publicKey(), to: recipient.publicKey(), amount: AMOUNT })).hash);

  console.log('\nDone. Copy the settle_signed and register_key links above into the evidence.');
}

main().catch((err) => {
  console.error('Demo failed:', err.code || err.message);
  process.exit(1);
});
