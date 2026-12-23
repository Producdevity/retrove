import { homeDirectories } from "../src/runtime/storage/records.ts";
import { readStored } from "../src/runtime/storage/save-cache.ts";

export function memoryStorage() {
  const paths = new Map(homeDirectories.map(name => [name, { dir: true }]));
  const inodes = new Map();
  const chunks = new Map();
  let next = 1;
  const store = m => ({
    get: key => structuredClone(m.get(key)), keys: () => [...m.keys()], put: (k, v) => m.set(k, structuredClone(v)),
    add: v => { m.set(next, structuredClone(v)); return next++; }, delete: k => m.delete(k)
  });
  const storage = { run: (_mode, fn) => fn({ paths: store(paths), inodes: store(inodes), chunks: {
    get: k => structuredClone(chunks.get(k.join(":"))), put: (k,v) => chunks.set(k.join(":"), structuredClone(v)),
    delete: k => chunks.delete(k.join(":")),
    deleteInode: id => { for (const key of chunks.keys()) if (key.startsWith(id + ":")) chunks.delete(key); }
  } }), node: () => undefined, async read(id, offset, count, write) {
    return (await storage.run("readonly", stores => readStored(stores, { id, offset, count }, write))).total;
  }, close() {}, inodes, chunks };
  return storage;
}
