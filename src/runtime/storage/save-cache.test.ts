import { expect, test } from "vite-plus/test";
import { SaveCache } from "./save-cache";
import type { SaveChanges } from "./save-changes";
import type { SaveStores } from "./stores";

const node = { size: 2, linked: true, refs: 1 };
const ignore = (): void => undefined;
function stores(contents: Uint8Array): SaveStores {
  const refuse = () => Promise.reject(new Error("Not part of this test."));
  const none = { keys: refuse, put: refuse, delete: refuse };
  return {
    paths: { ...none, get: refuse },
    inodes: { ...none, add: refuse, get: async () => ({ ...node }) },
    chunks: { ...none, deleteInode: refuse, get: async () => contents },
  };
}
function changed(contents: Uint8Array): SaveChanges {
  return new Map([[1, { node: { ...node }, cleared: false, blocks: new Map([[0, contents]]) }]]);
}

test("a read that ends after a newer commit does not put its old bytes in the cache", async () => {
  const cache = new SaveCache(ignore);
  let finish = ignore;
  const waiting = new Promise<void>((resolve) => (finish = resolve));
  const read = cache.load(
    async (operation) => {
      const old = await operation(stores(Uint8Array.of(1, 1)));
      await waiting;
      return old;
    },
    1,
    0,
    2,
    ignore,
  );
  cache.commit(changed(Uint8Array.of(2, 2)));
  finish();
  expect(await read).toBe(2);
  expect(cache.serve(1, 0, 2, ignore)).toBeUndefined();
});

test("a closed cache takes nothing in, neither from a read under way nor from a commit", async () => {
  let bytes = 0;
  const cache = new SaveCache((delta) => (bytes += delta));
  const read = cache.load((operation) => operation(stores(Uint8Array.of(1, 1))), 1, 0, 2, ignore);
  cache.close();
  await read;
  cache.commit(changed(Uint8Array.of(2, 2)));
  expect(cache.node(1)).toBeUndefined();
  expect(cache.serve(1, 0, 2, ignore)).toBeUndefined();
  expect(bytes).toBe(0);
});
