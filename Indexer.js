const COLLECTIONS = {
  events: 'omnipay_chain_events',
  reconciliation: 'omnipay_reconciliation',
  runs: 'omnipay_reconciliation_runs',
  state: 'omnipay_indexer_state',
};
const LEDGERS_PER_DAY = 17280;
const STROOPS_PER_XLM = 10000000n;
const ADDRESS_RE = /^G[A-Z2-7]{55}$/;

function text(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return value.toString();
  return String(value);
}

function plain(value) {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object' && !(value instanceof Uint8Array) && !Buffer.isBuffer(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) return Buffer.from(value).toString('hex');
  return value;
}

function decodeEvent(StellarSdk, ev) {
  const toScVal = (x) => (typeof x === 'string' ? StellarSdk.xdr.ScVal.fromXDR(x, 'base64') : x);
  const native = (x) => StellarSdk.scValToNative(toScVal(x));
  const topics = (ev.topic || []).map(native);
  const name = text(topics[0]);
  const base = {
    id: ev.id,
    name,
    ledger: Number(ev.ledger),
    ledgerClosedAt: ev.ledgerClosedAt,
    txHash: ev.txHash,
    contractId: text(ev.contractId),
    succeeded: ev.inSuccessfulContractCall !== false,
  };
  const value = ev.value === undefined ? null : native(ev.value);
  if (name === 'settled') {
    const body = value && typeof value === 'object' ? value : {};
    return {
      ...base,
      from: text(topics[1]),
      to: text(topics[2]),
      requestId: text(body.request_id),
      token: text(body.token),
      amountStroops: text(body.amount),
    };
  }
  return { ...base, topics: plain(topics.slice(1)), value: plain(value) };
}

async function fetchEvents({ server, contractId, startLedger, latestLedger, pageLimit = 200, windowSize = 5000, maxRequests = 2000 }) {
  const filters = [{ type: 'contract', contractIds: [contractId] }];
  const latest = latestLedger || Number((await server.getLatestLedger()).sequence);
  const byId = new Map();
  let retention = null;
  let cursor = null;
  let floor = startLedger;
  let requests = 0;
  for (let winStart = startLedger; winStart <= latest; winStart += windowSize) {
    const winEnd = winStart + windowSize;
    const last = winEnd > latest;
    let from = Math.max(winStart, floor);
    while (from < winEnd || last) {
      requests += 1;
      if (requests > maxRequests) throw new Error('Too many RPC requests while reading events');
      const request = { filters, startLedger: from, limit: pageLimit };
      if (!last) request.endLedger = winEnd;
      let res;
      try {
        res = await server.getEvents(request);
      } catch (err) {
        const range = /ledger range:\s*(\d+)\s*-\s*(\d+)/i.exec(String(err && err.message));
        if (range && Number(range[1]) > from) {
          floor = Number(range[1]);
          from = floor;
          continue;
        }
        throw err;
      }
      retention = {
        oldestLedger: res.oldestLedger,
        latestLedger: res.latestLedger,
        oldestLedgerCloseTime: res.oldestLedgerCloseTime,
        latestLedgerCloseTime: res.latestLedgerCloseTime,
      };
      cursor = res.cursor || cursor;
      const page = res.events || [];
      page.forEach((ev) => byId.set(ev.id, ev));
      if (page.length < pageLimit) break;
      const highest = page.reduce((m, ev) => Math.max(m, Number(ev.ledger)), 0);
      from = highest > from ? highest : from + 1;
    }
  }
  return { events: [...byId.values()], retention, cursor, startLedger: Math.max(startLedger, floor) };
}

function toMs(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'object' && typeof value.toMillis === 'function') return value.toMillis();
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

async function runIndexer({ StellarSdk, server, contractIds, store, days = 7, startLedger, now = () => Date.now() }) {
  const latest = await server.getLatestLedger();
  const from = startLedger || Math.max(1, Number(latest.sequence) - Math.ceil(days * LEDGERS_PER_DAY));
  const state = (await store.loadState()) || {};
  const stats = { fetched: 0, stored: 0, settled: 0, byName: {}, retention: null, latestLedger: Number(latest.sequence) };
  let coverageFromMs = state.coverageFromMs || null;
  for (const contractId of contractIds) {
    const resume = state.lastLedger && state.contractId === contractId ? Math.max(1, state.lastLedger - 2) : null;
    const got = await fetchEvents({ server, contractId, startLedger: resume || from, latestLedger: Number(latest.sequence) });
    const decoded = got.events.map((ev) => decodeEvent(StellarSdk, ev));
    stats.fetched += decoded.length;
    for (const d of decoded) {
      stats.byName[d.name] = (stats.byName[d.name] || 0) + 1;
      if (d.name === 'settled') stats.settled += 1;
    }
    await store.saveEvents(decoded.map((d) => ({ ...d, indexedAt: now() })));
    stats.stored += decoded.length;
    stats.retention = got.retention;
    const oldestMs = toMs(got.retention && got.retention.oldestLedgerCloseTime);
    if (oldestMs && (!coverageFromMs || oldestMs < coverageFromMs)) coverageFromMs = oldestMs;
    const maxLedger = decoded.reduce((m, d) => Math.max(m, d.ledger), 0);
    await store.saveState({
      contractId,
      lastLedger: Math.max(maxLedger, state.contractId === contractId ? state.lastLedger || 0 : 0),
      cursor: got.cursor || null,
      coverageFromMs,
      updatedAt: now(),
    });
  }
  stats.coverageFromMs = coverageFromMs;
  return stats;
}

function xlmToStroops(amount) {
  const [whole, fraction = ''] = Number(amount).toFixed(7).split('.');
  return BigInt(whole + fraction.padEnd(7, '0'));
}

function stroopsToXlm(stroops) {
  const s = BigInt(stroops);
  const whole = s / STROOPS_PER_XLM;
  const frac = String(s % STROOPS_PER_XLM).padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

function reconcile({ chainEvents, relayDocs, contractIds, coverageFromMs, walletOf = () => null, now = () => Date.now() }) {
  const contracts = new Set(contractIds);
  const settledEvents = chainEvents.filter((e) => e.name === 'settled' && e.succeeded !== false && (!e.contractId || contracts.has(e.contractId)));
  const eventByHash = new Map(settledEvents.map((e) => [e.txHash, e]));
  const relayByHash = new Map();
  for (const d of relayDocs) {
    for (const h of [d.sorobanTxHash, d.txHash]) if (h) relayByHash.set(h, d);
  }
  const results = [];
  const checkedAt = now();
  const seen = new Set();
  for (const d of relayDocs) {
    if (d.status !== 'settled' || !contracts.has(d.sorobanContractId)) continue;
    const hash = d.sorobanTxHash || d.txHash;
    const row = { kind: 'relay', relayId: d.id, txHash: hash || null, channel: d.channel || null, createdAt: d.createdAt || null, checkedAt, reasons: [], details: {} };
    if (!hash) {
      results.push({ ...row, status: 'mismatch', reasons: ['relay-missing-hash'] });
      continue;
    }
    const ev = eventByHash.get(hash);
    if (!ev) {
      const ms = toMs(d.createdAt);
      if (coverageFromMs && ms && ms < coverageFromMs) results.push({ ...row, status: 'not_checked', reasons: ['older-than-indexed-events'] });
      else results.push({ ...row, status: 'missing_on_chain', reasons: ['no-settled-event-for-hash'] });
      continue;
    }
    seen.add(ev.id);
    const reasons = [];
    const details = { eventId: ev.id, ledger: ev.ledger };
    const relayStroops = xlmToStroops(d.amount);
    if (relayStroops.toString() !== String(ev.amountStroops)) {
      reasons.push('amount');
      details.amount = { relay: String(d.amount), chain: stroopsToXlm(ev.amountStroops) };
    }
    if (typeof d.recipient === 'string' && ADDRESS_RE.test(d.recipient) && d.recipient !== ev.to) {
      reasons.push('recipient');
      details.recipient = { relay: d.recipient, chain: ev.to };
    }
    const wallet = walletOf(d.senderId);
    if (wallet && wallet !== ev.from) {
      reasons.push('sender');
      details.sender = { relay: wallet, chain: ev.from };
    }
    results.push({ ...row, status: reasons.length ? 'mismatch' : 'matched', reasons, details });
  }
  for (const ev of settledEvents) {
    if (seen.has(ev.id)) continue;
    const d = relayByHash.get(ev.txHash);
    if (d && d.status === 'settled') continue;
    const ms = toMs(ev.ledgerClosedAt);
    results.push({
      kind: 'chain',
      relayId: d ? d.id : null,
      txHash: ev.txHash,
      channel: d ? d.channel || null : null,
      createdAt: ev.ledgerClosedAt,
      checkedAt,
      status: d ? 'status_mismatch' : 'orphan_chain_event',
      reasons: [d ? `relay-status-${d.status}` : 'no-relay-record'],
      details: { eventId: ev.id, ledger: ev.ledger, amount: stroopsToXlm(ev.amountStroops), from: ev.from, to: ev.to, ledgerMs: ms },
    });
  }
  return results;
}

function summarize(results) {
  const count = (s) => results.filter((r) => r.status === s).length;
  const matched = count('matched');
  const checked = matched + count('mismatch') + count('missing_on_chain');
  return {
    total: results.length,
    checked,
    matched,
    mismatch: count('mismatch'),
    missingOnChain: count('missing_on_chain'),
    notChecked: count('not_checked'),
    orphanChainEvents: count('orphan_chain_event'),
    statusMismatch: count('status_mismatch'),
    matchedPercent: checked ? Math.round((matched / checked) * 10000) / 100 : null,
  };
}

function flagged(results) {
  return results.filter((r) => ['mismatch', 'missing_on_chain', 'orphan_chain_event', 'status_mismatch'].includes(r.status));
}

function createFirestoreStore(db) {
  const state = () => db.collection(COLLECTIONS.state).doc('main');
  async function writeAll(col, docs, idOf) {
    for (let i = 0; i < docs.length; i += 400) {
      const batch = db.batch();
      for (const doc of docs.slice(i, i + 400)) batch.set(db.collection(col).doc(idOf(doc)), doc, { merge: true });
      await batch.commit();
    }
  }
  return {
    saveEvents: (docs) => writeAll(COLLECTIONS.events, docs, (d) => d.id),
    loadEvents: async () => (await db.collection(COLLECTIONS.events).get()).docs.map((d) => d.data()),
    loadState: async () => {
      const snap = await state().get();
      return snap.exists ? snap.data() : null;
    },
    saveState: (data) => state().set(data, { merge: true }),
    saveReconciliation: (rows) => writeAll(COLLECTIONS.reconciliation, rows, (r) => r.relayId || `chain-${r.txHash}`),
    saveRun: (run) => db.collection(COLLECTIONS.runs).add(run),
  };
}

module.exports = { COLLECTIONS, LEDGERS_PER_DAY, decodeEvent, fetchEvents, runIndexer, reconcile, summarize, flagged, createFirestoreStore, xlmToStroops, stroopsToXlm };
