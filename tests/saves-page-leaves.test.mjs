import { IDBFactory } from "fake-indexeddb";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { SAVE_CHUNK_BYTES as CHUNK } from "../src/runtime/storage/records.ts";
import { Flag, countTransactions, pattern, saveStorage, savedFileHost } from "./saved-file-host.mjs";

const page = vi.hoisted(() => {
  const target = new EventTarget();
  vi.stubGlobal("window", target);
  vi.stubGlobal("document", { hidden: false });
  return target;
});
const leave = () => page.dispatchEvent(new Event("pagehide"));
const comeBack = () => page.dispatchEvent(new Event("pageshow"));
const FILE = "/Documents/a", EIO = 5;
const New = Flag.Both | Flag.Create | Flag.Truncate;
const open = [];
afterEach(async () => {
  comeBack();
  for (const guest of open.splice(0)) await guest.close();
});
function start(factory, namespace) {
  const guest = savedFileHost(saveStorage({ factory, namespace }));
  open.push(guest);
  return guest;
}
/** What the next page finds in the file. */
async function nextPage(factory, namespace, length) {
  const guest = start(factory, namespace), fd = await guest.open(FILE, Flag.Read);
  const found = await guest.pread(fd, length, 0);
  await end(guest);
  return found;
}
async function end(guest) {
  open.splice(open.indexOf(guest), 1);
  await guest.close();
}

test("a write that leaving interrupts fails, and the cache goes back to what is saved", async () => {
  const factory = new IDBFactory(), old = pattern(CHUNK + 100), guest = start(factory, "app");
  const writer = await guest.open(FILE, New), reader = await guest.open(FILE, Flag.Read);
  await guest.write(writer, old);
  expect(await guest.pread(reader, old.length, 0)).toEqual(old);
  // In memory: the answer needs no promise.
  expect(guest.pread(reader, old.length, 0)).toEqual(old);
  const late = guest.pwrite(writer, new Uint8Array(old.length).fill(9), 0);
  leave();
  expect(await late).toBe(-1);
  expect(guest.errno()).toBe(EIO);
  expect(await guest.pread(reader, old.length, 0)).toEqual(old);
  const count = countTransactions();
  try {
    expect(await guest.pwrite(writer, Uint8Array.of(1), 0)).toBe(-1);
    expect(count.readwrite).toBe(0);
  } finally {
    count.stop();
  }
  expect(await guest.pread(reader, old.length, 0)).toEqual(old);
  await end(guest).catch((error) => expect(error.errno).toBe(EIO));
  comeBack();
  expect(await nextPage(factory, "app", old.length)).toEqual(old);
});

test.each([
  ["the page comes back", comeBack],
  ["the page is only seen again", () => page.dispatchEvent(new Event("visibilitychange"))],
])("a stopped game cannot change its saves when %s, but a new one can", async (_, back) => {
  const factory = new IDBFactory(), old = pattern(100), guest = start(factory, "app");
  const fd = await guest.open(FILE, New);
  await guest.write(fd, old);
  leave();
  expect(await guest.pwrite(fd, Uint8Array.of(1), 0)).toBe(-1);
  back();
  // What a game may do after a failed save.
  expect(await guest.call("_ftruncate", fd, 0, 0)).toBe(-1);
  expect(await guest.call("_unlink", FILE)).toBe(-1);
  expect(await guest.call("_rename", FILE, "/Documents/b")).toBe(-1);
  expect(await guest.open(FILE, New)).toBe(-1);
  expect(await guest.pwrite(fd, Uint8Array.of(1), 0)).toBe(-1);
  expect(await guest.pread(fd, old.length, 0)).toEqual(old);
  await end(guest).catch((error) => expect(error.errno).toBe(EIO));
  expect(await nextPage(factory, "app", old.length)).toEqual(old);
  const next = start(factory, "app"), again = await next.open(FILE, Flag.Both);
  expect(await next.pwrite(again, Uint8Array.of(77), 0)).toBe(1);
});

test("whenever the page leaves, every confirmed write is saved and no other one is", async () => {
  let interrupted = 0;
  for (let steps = 0; steps < 60; steps++) {
    const factory = new IDBFactory(), guest = start(factory, "app");
    const fd = await guest.open(FILE, New);
    await guest.write(fd, new Uint8Array(CHUNK + 1));
    let confirmed = 0, stopped = false;
    const playing = (async () => {
      for (let value = 1; !stopped; value++) {
        const written = await guest.pwrite(fd, new Uint8Array(CHUNK + 1).fill(value), 0);
        if (written === CHUNK + 1) confirmed = value;
        else { interrupted++; break; }
      }
    })();
    for (let i = 0; i < steps; i++) await new Promise((resolve) => setImmediate(resolve));
    stopped = true;
    leave();
    await playing;
    // What the player does as its page goes away. Closing the file writes too, so it can fail,
    // but it always lets go of the saves: the next page can open them.
    await end(guest).catch((error) => expect(error.errno).toBe(EIO));
    comeBack();
    const found = await nextPage(factory, "app", CHUNK + 1);
    expect([found.length, ...new Set(found)]).toEqual([CHUNK + 1, confirmed]);
  }
  expect(interrupted).toBeGreaterThan(0);
});

test("closing the game first finishes the writes under way, so leaving after it loses nothing", async () => {
  const factory = new IDBFactory(), storage = saveStorage({ factory, namespace: "app", locks: null });
  await storage.database();
  const writing = storage.run("readwrite", async ({ paths, inodes }) => {
    // Long enough to outlast a close that does not wait.
    for (let i = 0; i < 50; i++) await inodes.get(1);
    await paths.put("Documents/late", { dir: true });
  });
  const written = expect(writing).resolves.toBeUndefined();
  await storage.close();
  leave();
  await written;
  comeBack();
  const next = saveStorage({ factory, namespace: "app" });
  expect(await next.run("readonly", ({ paths }) => paths.get("Documents/late"))).toEqual({ dir: true });
  await next.close();
});
