const { applyMismatch, restoreMismatch } = require('./scripts/mismatch-demo');
const { reconcile } = require('./Indexer');

const CONTRACT = 'CTEST';
function fakeDb(docs) {
  const store = { relay: new Map(docs.map((d) => [d.id, { ...d }])), demo: new Map() };
  const relayRef = (id) => ({ update: async (p) => Object.assign(store.relay.get(id), p) });
  return {
    store,
    collection: (name) => {
      if (name === 'omnipay_relay_transactions') {
        return {
          orderBy: () => ({ limit: () => ({ get: async () => ({ docs: [...store.relay.values()].map((d) => ({ id: d.id, data: () => d, ref: relayRef(d.id) })) }) }) }),
          doc: (id) => relayRef(id),
        };
      }
      return {
        doc: (id) => ({
          get: async () => ({ exists: store.demo.has(id), data: () => store.demo.get(id) }),
          set: async (v) => store.demo.set(id, v),
          delete: async () => store.demo.delete(id),
        }),
      };
    },
  };
}

const doc = (id, amount, status = 'settled') => ({ id, amount, status, sorobanContractId: CONTRACT, sorobanTxHash: id.repeat(64).slice(0, 64), createdAt: '2026-12-12T00:00:00Z' });

describe('mismatch demo', () => {
  test('changes one settled amount, and restores it exactly', async () => {
    const db = fakeDb([doc('a', 5), doc('b', 7)]);
    const out = await applyMismatch(db, CONTRACT);
    expect(db.store.relay.get(out.relayId).amount).toBe(out.from + 1);
    await restoreMismatch(db);
    expect(db.store.relay.get(out.relayId).amount).toBe(out.from);
    expect(db.store.demo.size).toBe(0);
  });
  test('refuses to apply twice', async () => {
    const db = fakeDb([doc('a', 5)]);
    await applyMismatch(db, CONTRACT);
    await expect(applyMismatch(db, CONTRACT)).rejects.toThrow(/already active/);
  });
  test('refuses to restore when nothing was changed', async () => {
    await expect(restoreMismatch(fakeDb([doc('a', 5)]))).rejects.toThrow(/No demo change/);
  });
  test('the reconciler flags the changed record as a mismatch', async () => {
    const db = fakeDb([doc('a', 5)]);
    const out = await applyMismatch(db, CONTRACT);
    const relayDocs = [...db.store.relay.values()];
    const chainEvents = [{ id: 'e1', name: 'settled', succeeded: true, contractId: CONTRACT, txHash: relayDocs[0].sorobanTxHash, amountStroops: String(out.from * 10000000), to: 'X', from: 'Y', ledger: 1 }];
    const rows = reconcile({ chainEvents, relayDocs, contractIds: [CONTRACT] });
    expect(rows[0]).toMatchObject({ status: 'mismatch', reasons: ['amount'] });
  });
});
