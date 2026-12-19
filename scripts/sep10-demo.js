const StellarSdk = require('stellar-sdk');

const BASE_URL = (process.env.SEP10_URL || 'https://omnipay.website').replace(/\/$/, '');
const PASSPHRASE = StellarSdk.Networks.TESTNET;

async function getChallenge(account) {
  const response = await fetch(`${BASE_URL}/auth?account=${encodeURIComponent(account)}`);
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

async function redeem(transaction) {
  const response = await fetch(`${BASE_URL}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transaction }),
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

function sign(xdr, keypair) {
  const tx = StellarSdk.TransactionBuilder.fromXDR(xdr, PASSPHRASE);
  tx.sign(keypair);
  return tx.toXDR();
}

function claimsOf(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

async function main() {
  const account = StellarSdk.Keypair.random();
  const stranger = StellarSdk.Keypair.random();
  console.log('Server:', BASE_URL);
  console.log('Account:', account.publicKey());

  const toml = await fetch(`${BASE_URL}/.well-known/stellar.toml`).then((r) => r.text());
  const endpoint = /WEB_AUTH_ENDPOINT="([^"]+)"/.exec(toml);
  const signingKey = /SIGNING_KEY="([^"]+)"/.exec(toml);
  console.log('\n1. stellar.toml advertises SEP-10');
  console.log('  WEB_AUTH_ENDPOINT:', endpoint ? endpoint[1] : 'missing');
  console.log('  SIGNING_KEY:', signingKey ? signingKey[1] : 'missing');

  console.log('\n2. Request a challenge');
  const challenge = await getChallenge(account.publicKey());
  if (challenge.status !== 200) throw new Error(`challenge failed (${challenge.status} ${challenge.body.error || ''})`);
  const tx = StellarSdk.TransactionBuilder.fromXDR(challenge.body.transaction, PASSPHRASE);
  console.log('  sequence number:', tx.sequence, '(never submitted on-chain)');
  console.log('  signed by server:', signingKey && StellarSdk.Keypair.fromPublicKey(signingKey[1]).verify(tx.hash(), tx.signatures[0].signature));

  console.log('\n3. Return the challenge signed by the account (should succeed)');
  const signed = sign(challenge.body.transaction, account);
  const first = await redeem(signed);
  if (first.status !== 200) throw new Error(`redeem failed (${first.status} ${first.body.error || ''})`);
  const claims = claimsOf(first.body.token);
  console.log('  session issued for:', claims.sub);
  console.log('  issuer:', claims.iss);
  console.log('  lasts (seconds):', claims.exp - claims.iat);

  console.log('\n4. Use the same signed challenge again (should be rejected)');
  const replay = await redeem(signed);
  console.log('  replay:', replay.status === 200 ? 'ACCEPTED (unexpected)' : `rejected (${replay.body.error})`);

  console.log('\n5. Challenge signed by a different key (should be rejected)');
  const second = await getChallenge(account.publicKey());
  const wrong = await redeem(sign(second.body.transaction, stranger));
  console.log('  wrong signer:', wrong.status === 200 ? 'ACCEPTED (unexpected)' : `rejected (${wrong.body.error})`);

  console.log('\n6. Challenge returned without any account signature (should be rejected)');
  const third = await getChallenge(account.publicKey());
  const unsigned = await redeem(third.body.transaction);
  console.log('  unsigned:', unsigned.status === 200 ? 'ACCEPTED (unexpected)' : `rejected (${unsigned.body.error})`);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error('Demo failed:', err.message);
  process.exit(1);
});
