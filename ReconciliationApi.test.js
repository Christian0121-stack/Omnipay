const { registerReconciliationRoutes } = require('./ReconciliationApi');

function fakeDb({ runs, rows }) {
  return {
    collection: (name) => ({
      orderBy: () => ({ limit: () => ({ get: async () => ({ empty: !runs.length, docs: runs.map((r) => ({ data: () => r })) }) }) }),
      where: (field, op, values) => ({
        get: async () => ({ docs: rows.filter((r) => values.includes(r.status)).map((r) => ({ data: () => r })) }),
      }),
      _name: name,
    }),
  };
}

function setup(db, requireAdminKey = (req, res, next) => next()) {
  let handler;
  const app = { get: (path, ...fns) => { handler = { path, fns }; } };
  registerReconciliationRoutes(app, { requireAdminKey, getDb: () => db });
  const call = async () => {
    const out = {};
    const res = { set: () => res, json: (b) => { out.body = b; }, status: (c) => { out.code = c; return res; } };
    await handler.fns[handler.fns.length - 1]({}, res);
    return out;
  };
  return { handler, call };
}

describe('reconciliation endpoint', () => {
  test('is protected by the admin key and uses the admin path', () => {
    const guard = () => {};
    const { handler } = setup(fakeDb({ runs: [], rows: [] }), guard);
    expect(handler.path).toBe('/api/admin/reconciliation');
    expect(handler.fns[0]).toBe(guard);
  });
  test('returns the latest run and only flagged rows, newest first', async () => {
    const rows = [
      { status: 'matched', txHash: 'a', createdAt: '2026-12-10T00:00:00Z' },
      { status: 'mismatch', txHash: 'b', createdAt: '2026-12-11T00:00:00Z' },
      { status: 'orphan_chain_event', txHash: 'c', createdAt: '2026-12-12T00:00:00Z' },
      { status: 'not_checked', txHash: 'd', createdAt: '2026-12-01T00:00:00Z' },
    ];
    const { call } = setup(fakeDb({ runs: [{ at: 5, summary: { matched: 1 } }], rows }));
    const out = await call();
    expect(out.body.run.at).toBe(5);
    expect(out.body.flagged.map((r) => r.txHash)).toEqual(['c', 'b']);
  });
  test('returns no run when nothing was saved yet', async () => {
    const { call } = setup(fakeDb({ runs: [], rows: [] }));
    const out = await call();
    expect(out.body).toEqual({ run: null, flagged: [] });
  });
});
