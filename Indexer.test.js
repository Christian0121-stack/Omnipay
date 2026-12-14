const StellarSdk = require('stellar-sdk');
const { decodeEvent, fetchEvents, runIndexer, reconcile, summarize, flagged, xlmToStroops, stroopsToXlm } = require('./Indexer');

const { xdr, nativeToScVal, Address, Keypair, Asset, Networks } = StellarSdk;
const CONTRACT = 'CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM';
const TOKEN = Asset.native().contractId(Networks.TESTNET);
const A = Keypair.random().publicKey();
const B = Keypair.random().publicKey();
const C = Keypair.random().publicKey();
const hash = (n) => String(n).repeat(64).slice(0, 64);

function settledEvent({ n, from = A, to = B, amount = 50000000n, requestId = `req-${n}`, ledger = 1000 + n, txHash = hash(n), raw = false }) {
  const entries = [
    ['amount', nativeToScVal(BigInt(amount), { type: 'i128' })],
    ['request_id', nativeToScVal(requestId, { type: 'string' })],
    ['token', new Address(TOKEN).toScVal()],
  ].map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v }));
  const topic = [xdr.ScVal.scvSymbol('settled'), new Address(from).toScVal(), new Address(to).toScVal()];
  const value = xdr.ScVal.scvMap(entries);
  return {
    id: `${String(ledger).padStart(10, '0')}-0000000001`,
    type: 'contract',
    ledger,
    ledgerClosedAt: new Date(Date.UTC(2026, 11, 10, 0, 0, n)).toISOString(),
    txHash,
    contractId: CONTRACT,
    topic: raw ? topic.map((t) => t.toXDR('base64')) : topic,
    value: raw ? value.toXDR('base64') : value,
  };
}

function keyEvent(n) {
  return {
    id: `${String(2000 + n).padStart(10, '0')}-0000000001`,
    type: 'contract',
    ledger: 2000 + n,
    ledgerClosedAt: '2026-12-11T03:00:00Z',
    txHash: hash('f'),
    contractId: CONTRACT,
    topic: [xdr.ScVal.scvSymbol('key_set'), new Address(A).toScVal()],
    value: nativeToScVal(Buffer.alloc(32, 7)),
  };
}

const retention = { oldestLedger: 900, latestLedger: 5000, oldestLedgerCloseTime: '2026-12-08T00:00:00Z', latestLedgerCloseTime: '2026-12-14T00:00:00Z' };

describe('decodeEvent', () => {
  test('decodes a settled event', () => {
    const d = decodeEvent(StellarSdk, settledEvent({ n: 1 }));
    expect(d).toMatchObject({ name: 'settled', from: A, to: B, requestId: 'req-1', token: TOKEN, amountStroops: '50000000', txHash: hash(1), contractId: CONTRACT });
  });
  test('decodes events that arrive as base64 XDR', () => {
    const d = decodeEvent(StellarSdk, settledEvent({ n: 2, raw: true }));
    expect(d).toMatchObject({ name: 'settled', from: A, to: B, amountStroops: '50000000' });
  });
  test('keeps other events as generic records', () => {
    const d = decodeEvent(StellarSdk, keyEvent(1));
    expect(d.name).toBe('key_set');
    expect(d.topics[0]).toBe(A);
    expect(typeof d.value).toBe('string');
  });
});

describe('fetchEvents', () => {
  test('reads the whole range window by window, even when the first windows are empty', async () => {
    const getEvents = jest.fn(async (req) => {
      const events = req.startLedger <= 12000 && (req.endLedger === undefined || req.endLedger > 12000) ? [settledEvent({ n: 1, ledger: 12000 })] : [];
      return { events, cursor: 'c', ...retention };
    });
    const out = await fetchEvents({ server: { getEvents }, contractId: CONTRACT, startLedger: 1000, latestLedger: 16000, windowSize: 5000 });
    expect(out.events).toHaveLength(1);
    expect(getEvents.mock.calls.map((c) => [c[0].startLedger, c[0].endLedger])).toEqual([
      [1000, 6000],
      [6000, 11000],
      [11000, 16000],
      [16000, undefined],
    ]);
    expect(out.retention.oldestLedger).toBe(900);
  });
  test('keeps reading inside a window while the pages are full', async () => {
    const pages = [
      { events: [settledEvent({ n: 1, ledger: 1100 }), settledEvent({ n: 2, ledger: 1200 })], cursor: 'c1', ...retention },
      { events: [settledEvent({ n: 2, ledger: 1200 }), settledEvent({ n: 3, ledger: 1300 })], cursor: 'c2', ...retention },
      { events: [settledEvent({ n: 3, ledger: 1300 })], cursor: 'c3', ...retention },
    ];
    const getEvents = jest.fn(async () => pages.shift());
    const out = await fetchEvents({ server: { getEvents }, contractId: CONTRACT, startLedger: 1000, latestLedger: 2000, pageLimit: 2 });
    expect(out.events).toHaveLength(3);
    expect(getEvents.mock.calls[1][0].startLedger).toBe(1200);
    expect(getEvents.mock.calls[2][0].startLedger).toBe(1300);
  });
  test('moves the start ledger up when the RPC says it is too old', async () => {
    const getEvents = jest
      .fn()
      .mockRejectedValueOnce(new Error('startLedger must be within the ledger range: 4000 - 5000'))
      .mockResolvedValue({ events: [], cursor: 'c', ...retention });
    const out = await fetchEvents({ server: { getEvents }, contractId: CONTRACT, startLedger: 10, latestLedger: 4500, windowSize: 5000 });
    expect(getEvents.mock.calls[1][0].startLedger).toBe(4000);
    expect(out.startLedger).toBe(4000);
  });
  test('throws other errors', async () => {
    const getEvents = jest.fn().mockRejectedValue(new Error('boom'));
    await expect(fetchEvents({ server: { getEvents }, contractId: CONTRACT, startLedger: 1, latestLedger: 10 })).rejects.toThrow('boom');
  });
});

function memoryStore() {
  const events = new Map();
  let state = null;
  return {
    events,
    saveEvents: async (docs) => docs.forEach((d) => events.set(d.id, d)),
    loadState: async () => state,
    saveState: async (s) => {
      state = { ...(state || {}), ...s };
    },
    get state() {
      return state;
    },
  };
}

describe('runIndexer', () => {
  test('stores events once, even when run twice', async () => {
    const store = memoryStore();
    const server = {
      getLatestLedger: async () => ({ sequence: 5000 }),
      getEvents: jest.fn(async () => ({ events: [settledEvent({ n: 1 }), settledEvent({ n: 2 }), keyEvent(1)], cursor: 'c', ...retention })),
    };
    const first = await runIndexer({ StellarSdk, server, contractIds: [CONTRACT], store, now: () => 1 });
    await runIndexer({ StellarSdk, server, contractIds: [CONTRACT], store, now: () => 2 });
    expect(first).toMatchObject({ fetched: 3, settled: 2 });
    expect(first.byName).toEqual({ settled: 2, key_set: 1 });
    expect(store.events.size).toBe(3);
    expect(store.state.lastLedger).toBe(2001);
    expect(store.state.coverageFromMs).toBe(Date.parse('2026-12-08T00:00:00Z'));
  });
  test('coverage never moves forward', async () => {
    const store = memoryStore();
    await store.saveState({ coverageFromMs: Date.parse('2026-12-01T00:00:00Z') });
    const server = { getLatestLedger: async () => ({ sequence: 5000 }), getEvents: async () => ({ events: [], cursor: 'c', ...retention }) };
    const out = await runIndexer({ StellarSdk, server, contractIds: [CONTRACT], store });
    expect(out.coverageFromMs).toBe(Date.parse('2026-12-01T00:00:00Z'));
  });
});

function relay(id, n, extra = {}) {
  return { id, status: 'settled', channel: 'api', amount: 5, recipient: B, senderId: 'u1', sorobanContractId: CONTRACT, sorobanTxHash: hash(n), txHash: hash(n), createdAt: '2026-12-10T00:00:00.000Z', ...extra };
}
const decoded = (n, extra = {}) => ({ ...decodeEvent(StellarSdk, settledEvent({ n, ...extra })), succeeded: true });
const base = { contractIds: [CONTRACT], coverageFromMs: Date.parse('2026-12-08T00:00:00Z'), walletOf: (uid) => (uid === 'u1' ? A : null) };

describe('reconcile', () => {
  test('matches a relay record with its chain event', () => {
    const out = reconcile({ ...base, chainEvents: [decoded(1)], relayDocs: [relay('r1', 1)] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ status: 'matched', relayId: 'r1' });
    expect(summarize(out)).toMatchObject({ matched: 1, matchedPercent: 100 });
  });
  test('flags a different amount', () => {
    const out = reconcile({ ...base, chainEvents: [decoded(1)], relayDocs: [relay('r1', 1, { amount: 6 })] });
    expect(out[0].status).toBe('mismatch');
    expect(out[0].reasons).toEqual(['amount']);
    expect(out[0].details.amount).toEqual({ relay: '6', chain: '5' });
  });
  test('flags a different recipient and sender', () => {
    const out = reconcile({ ...base, chainEvents: [decoded(1, { to: C, from: C })], relayDocs: [relay('r1', 1)] });
    expect(out[0].reasons).toEqual(['recipient', 'sender']);
  });
  test('flags a settled payment that is not on chain', () => {
    const out = reconcile({ ...base, chainEvents: [], relayDocs: [relay('r1', 1)] });
    expect(out[0].status).toBe('missing_on_chain');
  });
  test('does not judge payments older than the indexed window', () => {
    const out = reconcile({ ...base, chainEvents: [], relayDocs: [relay('r1', 1, { createdAt: '2026-12-01T00:00:00Z' })] });
    expect(out[0].status).toBe('not_checked');
    expect(summarize(out).checked).toBe(0);
  });
  test('flags a chain event with no relay record', () => {
    const out = reconcile({ ...base, chainEvents: [decoded(1), decoded(2)], relayDocs: [relay('r1', 1)] });
    const orphan = out.find((r) => r.status === 'orphan_chain_event');
    expect(orphan.txHash).toBe(hash(2));
    expect(flagged(out)).toHaveLength(1);
  });
  test('flags a chain event whose relay record is not settled', () => {
    const out = reconcile({ ...base, chainEvents: [decoded(1)], relayDocs: [relay('r1', 1, { status: 'failed' })] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ status: 'status_mismatch', reasons: ['relay-status-failed'] });
  });
  test('ignores relay records for other contracts and unsettled ones', () => {
    const out = reconcile({ ...base, chainEvents: [], relayDocs: [relay('r1', 1, { sorobanContractId: 'COTHER' }), relay('r2', 2, { status: 'validation_failed' })] });
    expect(out).toHaveLength(0);
  });
  test('reaches 100 percent over 50 payments', () => {
    const chainEvents = [];
    const relayDocs = [];
    for (let n = 1; n <= 55; n += 1) {
      chainEvents.push(decoded(n));
      relayDocs.push(relay(`r${n}`, n));
    }
    const s = summarize(reconcile({ ...base, chainEvents, relayDocs }));
    expect(s).toMatchObject({ checked: 55, matched: 55, mismatch: 0, matchedPercent: 100 });
  });
});

describe('amount helpers', () => {
  test('convert between XLM and stroops', () => {
    expect(xlmToStroops(1.5)).toBe(15000000n);
    expect(xlmToStroops(0.0000001)).toBe(1n);
    expect(stroopsToXlm('15000000')).toBe('1.5');
    expect(stroopsToXlm('50000000')).toBe('5');
  });
});
