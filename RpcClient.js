function createRpcClient(url, fetchImpl) {
  const doFetch = fetchImpl || globalThis.fetch;
  let id = 0;

  async function call(method, params) {
    id += 1;
    const res = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    if (!res.ok) throw new Error(`RPC ${method} failed with HTTP ${res.status}`);
    const body = await res.json();
    if (body.error) {
      const detail = body.error.message || JSON.stringify(body.error);
      throw new Error(detail);
    }
    return body.result;
  }

  const seconds = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n * 1000 : null;
  };

  return {
    async getLatestLedger() {
      const r = await call('getLatestLedger');
      return { sequence: Number(r.sequence), id: r.id, protocolVersion: r.protocolVersion };
    },
    async getEvents(request) {
      const r = await call('getEvents', request.cursor
        ? { filters: request.filters, pagination: { cursor: request.cursor, limit: request.limit } }
        : {
          startLedger: request.startLedger,
          ...(request.endLedger ? { endLedger: request.endLedger } : {}),
          filters: request.filters,
          pagination: { limit: request.limit },
        });
      return {
        events: (r.events || []).map((e) => ({
          id: e.id,
          ledger: Number(e.ledger),
          ledgerClosedAt: e.ledgerClosedAt,
          contractId: e.contractId,
          txHash: e.txHash,
          topic: e.topic,
          value: e.value,
          inSuccessfulContractCall: e.inSuccessfulContractCall,
        })),
        cursor: r.cursor,
        latestLedger: Number(r.latestLedger),
        oldestLedger: Number(r.oldestLedger),
        latestLedgerCloseTime: seconds(r.latestLedgerCloseTime),
        oldestLedgerCloseTime: seconds(r.oldestLedgerCloseTime),
      };
    },
  };
}

module.exports = { createRpcClient };
