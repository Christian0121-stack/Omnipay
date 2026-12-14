require('dotenv').config();
const path = require('path');
const fs = require('fs');
const StellarSdk = require('stellar-sdk');
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { createRpcClient } = require('../RpcClient');
const { runIndexer, reconcile, summarize, flagged, createFirestoreStore, COLLECTIONS } = require('../Indexer');

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const RPC_URL = (process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org').trim();
const CONTRACT_ID = (process.env.SOROBAN_V2_CONTRACT_ID || 'CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM').trim();
const days = Number(opt('days', 7));
const dryRun = flag('no-write');

function memoryStore() {
  const events = new Map();
  let state = null;
  return {
    saveEvents: async (docs) => docs.forEach((d) => events.set(d.id, d)),
    loadEvents: async () => [...events.values()],
    loadState: async () => state,
    saveState: async (s) => {
      state = { ...(state || {}), ...s };
    },
    saveReconciliation: async () => {},
    saveRun: async () => {},
  };
}

(async () => {
  const keyPath = path.resolve(process.env.FIREBASE_SERVICE_ACCOUNT_PATH || './serviceAccountKey.json');
  if (!fs.existsSync(keyPath)) throw new Error(`Service account file not found at: ${keyPath}`);
  initializeApp({ credential: cert(require(keyPath)) });
  const db = getFirestore();
  const store = dryRun ? memoryStore() : createFirestoreStore(db);
  const server = createRpcClient(RPC_URL);

  console.log(`RPC: ${RPC_URL}`);
  console.log(`Contract: ${CONTRACT_ID}`);
  console.log(dryRun ? 'Mode: dry run (nothing is written to Firestore)' : 'Mode: writing events and results to Firestore');

  const stats = await runIndexer({ StellarSdk, server, contractIds: [CONTRACT_ID], store, days });
  console.log(`\nEvents read from the chain: ${stats.fetched} (settled: ${stats.settled})`);
  console.log('By type:', JSON.stringify(stats.byName));
  if (stats.retention) console.log(`RPC keeps events from ledger ${stats.retention.oldestLedger} (${stats.retention.oldestLedgerCloseTime})`);
  console.log(`Events are checked from: ${stats.coverageFromMs ? new Date(stats.coverageFromMs).toISOString() : 'unknown'}`);

  const chainEvents = await store.loadEvents();
  const relaySnap = await db.collection('omnipay_relay_transactions').get();
  const relayDocs = relaySnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const usersSnap = await db.collection('users').select('walletPublic').get();
  const wallets = new Map(usersSnap.docs.map((d) => [d.id, d.get('walletPublic')]));

  const results = reconcile({
    chainEvents,
    relayDocs,
    contractIds: [CONTRACT_ID],
    coverageFromMs: stats.coverageFromMs,
    walletOf: (uid) => wallets.get(uid) || null,
  });
  const summary = summarize(results);
  console.log('\nReconciliation');
  console.log(`  Checked:             ${summary.checked}`);
  console.log(`  Matched:             ${summary.matched}${summary.matchedPercent === null ? '' : ` (${summary.matchedPercent}%)`}`);
  console.log(`  Mismatch:            ${summary.mismatch}`);
  console.log(`  Missing on chain:    ${summary.missingOnChain}`);
  console.log(`  Chain only (orphan): ${summary.orphanChainEvents}`);
  console.log(`  Status mismatch:     ${summary.statusMismatch}`);
  console.log(`  Not checked (older than the indexed events): ${summary.notChecked}`);

  const bad = flagged(results);
  if (bad.length) {
    console.log('\nFlagged:');
    for (const r of bad.slice(0, 40)) console.log(`  ${r.status.padEnd(18)} ${String(r.txHash || '').slice(0, 12)}...  relay ${r.relayId || '-'}  ${r.reasons.join(',')}`);
    if (bad.length > 40) console.log(`  ...and ${bad.length - 40} more`);
  }

  if (!dryRun) {
    await store.saveReconciliation(results);
    await store.saveRun({ at: Date.now(), contractId: CONTRACT_ID, summary, indexed: { fetched: stats.fetched, settled: stats.settled }, coverageFromMs: stats.coverageFromMs || null });
    console.log(`\nSaved to ${COLLECTIONS.events}, ${COLLECTIONS.reconciliation} and ${COLLECTIONS.runs}.`);
  }
  process.exit(0);
})().catch((err) => {
  console.error('Indexer failed:', err.message);
  process.exit(1);
});
