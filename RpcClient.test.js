const { createRpcClient } = require('./RpcClient');

const reply = (result, error) => async () => ({ ok: true, status: 200, json: async () => (error ? { error } : { result }) });

describe('createRpcClient', () => {
  test('reads the latest ledger without decoding the header', async () => {
    const rpc = createRpcClient('http://x', reply({ id: 'abc', sequence: 123, protocolVersion: 26, headerXdr: 'zzz' }));
    expect(await rpc.getLatestLedger()).toEqual({ sequence: 123, id: 'abc', protocolVersion: 26 });
  });

  test('sends a start ledger first and a cursor after that', async () => {
    const sent = [];
    const rpc = createRpcClient('http://x', async (u, o) => {
      sent.push(JSON.parse(o.body).params);
      return { ok: true, status: 200, json: async () => ({ result: { events: [], cursor: 'c1', latestLedger: 10, oldestLedger: 5, latestLedgerCloseTime: '100', oldestLedgerCloseTime: '50' } }) };
    });
    const filters = [{ type: 'contract', contractIds: ['C'] }];
    const first = await rpc.getEvents({ filters, startLedger: 7, limit: 200 });
    await rpc.getEvents({ filters, cursor: 'c1', limit: 200 });
    expect(sent[0]).toEqual({ startLedger: 7, filters, pagination: { limit: 200 } });
    expect(sent[1]).toEqual({ filters, pagination: { cursor: 'c1', limit: 200 } });
    expect(first.oldestLedgerCloseTime).toBe(50000);
    expect(first.latestLedger).toBe(10);
  });

  test('sends the end ledger only when one is given', async () => {
    const sent = [];
    const rpc = createRpcClient('http://x', async (u, o) => {
      sent.push(JSON.parse(o.body).params);
      return { ok: true, status: 200, json: async () => ({ result: { events: [], latestLedger: 1, oldestLedger: 1 } }) };
    });
    await rpc.getEvents({ filters: [], startLedger: 5, endLedger: 9, limit: 3 });
    expect(sent[0]).toEqual({ startLedger: 5, endLedger: 9, filters: [], pagination: { limit: 3 } });
  });

  test('keeps the RPC error message so the retention range can be read', async () => {
    const rpc = createRpcClient('http://x', reply(null, { code: -32602, message: 'startLedger must be within the ledger range: 500 - 900' }));
    await expect(rpc.getEvents({ filters: [], startLedger: 1, limit: 1 })).rejects.toThrow(/ledger range: 500 - 900/);
  });

  test('fails on an HTTP error', async () => {
    const rpc = createRpcClient('http://x', async () => ({ ok: false, status: 503, json: async () => ({}) }));
    await expect(rpc.getLatestLedger()).rejects.toThrow(/HTTP 503/);
  });
});
