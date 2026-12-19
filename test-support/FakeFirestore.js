function createFakeDb() {
  const store = new Map();
  let lock = Promise.resolve();
  const bucket = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  };
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const snapOf = (name, id) => {
    const data = bucket(name).get(id);
    return { id, exists: data !== undefined, data: () => (data === undefined ? undefined : clone(data)) };
  };
  const refOf = (name, id) => ({
    id,
    path: `${name}/${id}`,
    get: async () => snapOf(name, id),
    set: async (data, opts) => {
      bucket(name).set(id, opts && opts.merge ? { ...(bucket(name).get(id) || {}), ...clone(data) } : clone(data));
    },
    update: async (patch) => {
      if (!bucket(name).has(id)) throw new Error('NOT_FOUND');
      bucket(name).set(id, { ...bucket(name).get(id), ...clone(patch) });
    },
    delete: async () => {
      bucket(name).delete(id);
    },
  });
  const queryOf = (name, filters) => ({
    where: (field, op, value) => queryOf(name, [...filters, { field, op, value }]),
    get: async () => {
      const docs = [...bucket(name).keys()]
        .map((id) => snapOf(name, id))
        .filter((s) => filters.every((f) => (f.op === 'in' ? f.value.includes(s.data()[f.field]) : s.data()[f.field] === f.value)))
        .map((s) => ({ id: s.id, data: s.data, ref: refOf(name, s.id) }));
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  });
  return {
    store,
    collection: (name) => ({ doc: (id) => refOf(name, id), ...queryOf(name, []) }),
    runTransaction: (fn) => {
      const run = lock.then(() =>
        fn({
          get: (ref) => ref.get(),
          set: (ref, data) => ref.set(data),
          update: (ref, patch) => ref.update(patch),
        })
      );
      lock = run.catch(() => {});
      return run;
    },
  };
}

module.exports = { createFakeDb };
