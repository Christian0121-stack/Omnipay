const COLLECTION = 'omnipay_relay_transactions';
const DEMO = { collection: 'omnipay_reconciliation_demo', doc: 'original' };

async function applyMismatch(db, contractId) {
  const ref = db.collection(DEMO.collection).doc(DEMO.doc);
  if ((await ref.get()).exists) throw new Error('A demo change is already active. Run restore first.');
  const snap = await db.collection(COLLECTION).orderBy('createdAt', 'desc').limit(100).get();
  const pick = snap.docs.find((d) => {
    const v = d.data();
    return v.status === 'settled' && v.sorobanContractId === contractId && typeof v.amount === 'number' && (v.sorobanTxHash || v.txHash);
  });
  if (!pick) throw new Error('No recent settled payment found to use for the demo.');
  const original = pick.data().amount;
  await ref.set({ relayId: pick.id, amount: original, changedAt: Date.now() });
  await pick.ref.update({ amount: original + 1 });
  return { relayId: pick.id, from: original, to: original + 1 };
}

async function restoreMismatch(db) {
  const ref = db.collection(DEMO.collection).doc(DEMO.doc);
  const snap = await ref.get();
  if (!snap.exists) throw new Error('No demo change to restore.');
  const { relayId, amount } = snap.data();
  await db.collection(COLLECTION).doc(relayId).update({ amount });
  await ref.delete();
  return { relayId, amount };
}

module.exports = { applyMismatch, restoreMismatch, DEMO };

if (require.main === module) {
  require('dotenv').config();
  const path = require('path');
  const fs = require('fs');
  const { initializeApp, cert } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  const mode = process.argv[2];
  const contractId = (process.env.SOROBAN_V2_CONTRACT_ID || 'CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM').trim();
  (async () => {
    if (!['apply', 'restore'].includes(mode)) throw new Error('Use: node scripts/mismatch-demo.js apply | restore');
    const keyPath = path.resolve(process.env.FIREBASE_SERVICE_ACCOUNT_PATH || './serviceAccountKey.json');
    if (!fs.existsSync(keyPath)) throw new Error(`Service account file not found at: ${keyPath}`);
    initializeApp({ credential: cert(require(keyPath)) });
    const db = getFirestore();
    if (mode === 'apply') {
      const r = await applyMismatch(db, contractId);
      console.log(`Changed the amount of relay record ${r.relayId} from ${r.from} to ${r.to}. The chain still says ${r.from}.`);
      console.log('Now run: node scripts/run-indexer.js   then open /reconciliation.html');
      console.log('When done, run: node scripts/mismatch-demo.js restore');
    } else {
      const r = await restoreMismatch(db);
      console.log(`Restored relay record ${r.relayId} to amount ${r.amount}.`);
      console.log('Now run: node scripts/run-indexer.js   so the flag clears.');
    }
    process.exit(0);
  })().catch((err) => {
    console.error('Failed:', err.message);
    process.exit(1);
  });
}
