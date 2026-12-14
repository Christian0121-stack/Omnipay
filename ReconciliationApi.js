const { COLLECTIONS } = require('./Indexer');

const FLAGGED = ['mismatch', 'missing_on_chain', 'orphan_chain_event', 'status_mismatch'];

function registerReconciliationRoutes(app, { requireAdminKey, getDb, limiter }) {
  const guards = limiter ? [requireAdminKey, limiter] : [requireAdminKey];
  app.get('/api/admin/reconciliation', ...guards, async (_req, res) => {
    try {
      const db = getDb();
      const runSnap = await db.collection(COLLECTIONS.runs).orderBy('at', 'desc').limit(1).get();
      const run = runSnap.empty ? null : runSnap.docs[0].data();
      const flaggedSnap = await db.collection(COLLECTIONS.reconciliation).where('status', 'in', FLAGGED).get();
      const flagged = flaggedSnap.docs
        .map((d) => d.data())
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, 200);
      res.set('Cache-Control', 'no-store');
      res.json({ run, flagged });
    } catch (err) {
      console.error('[api/admin/reconciliation] failed:', err.message);
      res.status(500).json({ error: 'internal error' });
    }
  });
}

module.exports = { registerReconciliationRoutes, FLAGGED };
