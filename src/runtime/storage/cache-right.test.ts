import { expect, test } from "vite-plus/test";
import { CacheRight } from "./cache-right";
import { SaveDatabase } from "./names";
import { SavesInUse } from "./saves-in-use";

function tab(namespace: string, locks: LockManager = navigator.locks, limitMs = 2000) {
  const events: string[] = [];
  const right = new CacheRight(locks, namespace, () => events.push("lost"), limitMs);
  return { right, events };
}
/** Holds the cache lock like a tab that the system has frozen: it hears of nothing. */
async function frozenTab(namespace: string): Promise<() => Promise<void>> {
  let end = (): void => undefined;
  let held: Promise<unknown> = Promise.resolve();
  await new Promise<void>((ready) => {
    held = navigator.locks.request(SaveDatabase.CachePrefix + namespace, () => {
      ready();
      return new Promise<void>((resolve) => (end = resolve));
    });
  });
  return async () => {
    end();
    await held;
  };
}
type Refusal = (name: string, options: LockOptions) => boolean;
const Refuse = {
  signal: (name, { ifAvailable }) => !!ifAvailable && name.startsWith(SaveDatabase.SignalPrefix),
  steal: (_, { steal }) => !!steal,
  exclusive: (name, { ifAvailable }) => !!ifAvailable && name.startsWith(SaveDatabase.CachePrefix),
  shared: (_, { mode }) => mode === "shared",
} satisfies Record<string, Refusal>;
/** The browser's locks, except that some requests fail. */
function failingLocks(refuses: Refusal): LockManager {
  return new Proxy(navigator.locks, {
    get: (locks, key) =>
      key === "query"
        ? () => locks.query()
        : (name: string, options: LockOptions, callback: LockGrantedCallback<unknown>) =>
            refuses(name, options)
              ? Promise.reject(new DOMException("No locks here.", "InvalidStateError"))
              : locks.request(name, options, callback),
  });
}
async function locksOf(namespace: string): Promise<unknown[]> {
  await new Promise((resolve) => setTimeout(resolve));
  const { held = [], pending = [] } = await navigator.locks.query();
  return [...held, ...pending].filter(({ name }) => name?.endsWith(namespace));
}

test("one tab may cache; a second is let in only after the first has dropped its cache", async () => {
  const namespace = crypto.randomUUID(),
    first = tab(namespace),
    second = tab(namespace);
  await first.right.acquire();
  expect(first.right.sole).toBe(true);
  await second.right.acquire().then(() => first.events.push("second in"));
  expect(first.events).toEqual(["lost", "second in"]);
  expect([first.right.sole, second.right.sole]).toEqual([false, false]);
  await first.right.release();
  await second.right.release();
});

test("tabs opened together never leave one caching beside another, nor waiting for ever", async () => {
  for (let round = 0; round < 30; round++) {
    const namespace = crypto.randomUUID();
    const tabs = Array.from({ length: 2 + (round % 4) }, () => tab(namespace));
    await Promise.all(
      tabs.map(async ({ right }, index) => {
        for (let wait = 0; wait < (index * round) % 7; wait++) await navigator.locks.query();
        await right.acquire();
        if ((index + round) % 3 === 0) await right.release();
      }),
    );
    const open = tabs.filter((_, index) => (index + round) % 3 !== 0);
    if (open.length > 1) expect(open.filter(({ right }) => right.sole)).toEqual([]);
    await Promise.all(open.map(({ right }) => right.release()));
    const next = tab(namespace);
    await next.right.acquire();
    expect(next.right.sole).toBe(true);
    await next.right.release();
  }
});

test("releasing while still acquiring leaves no lock behind", async () => {
  const namespace = crypto.randomUUID(),
    { right } = tab(namespace);
  const acquired = expect(right.acquire()).rejects.toThrow("The saves were closed.");
  await right.release();
  await acquired;
  expect(right.sole).toBe(false);
  await right.release();
  expect(await locksOf(namespace)).toEqual([]);
});

test("a tab waits for as long as another still holds the cache", async () => {
  const namespace = crypto.randomUUID(),
    { right, events } = tab(namespace);
  let letGo = (): void => undefined;
  const slow = navigator.locks.request(
    SaveDatabase.CachePrefix + namespace,
    () => new Promise<void>((resolve) => (letGo = resolve)),
  );
  const acquired = right.acquire().then(() => events.push("in"));
  for (let i = 0; i < 20; i++) await navigator.locks.query();
  expect(events).toEqual([]);
  events.push("let go");
  letGo();
  await Promise.all([acquired, slow]);
  expect(events).toEqual(["let go", "in"]);
  await right.release();
});

test("the wait for a frozen tab ends in an error, and a later try works once it is gone", async () => {
  const namespace = crypto.randomUUID(),
    end = await frozenTab(namespace),
    second = tab(namespace, navigator.locks, 30);
  await expect(second.right.acquire()).rejects.toBeInstanceOf(SavesInUse);
  await second.right.release();
  await end();
  const later = tab(namespace);
  await later.right.acquire();
  expect(later.right.sole).toBe(true);
  await later.right.release();
  expect(await locksOf(namespace)).toEqual([]);
});

test("releasing ends the wait for a frozen tab at once", async () => {
  const namespace = crypto.randomUUID(),
    end = await frozenTab(namespace),
    { right } = tab(namespace, navigator.locks, 60_000);
  const acquired = expect(right.acquire()).rejects.toThrow("The saves were closed.");
  await locksOf(namespace);
  await right.release();
  await acquired;
  await end();
  expect(await locksOf(namespace)).toEqual([]);
});

test.each(["signal", "exclusive"] as const)(
  "when the %s lock fails the saves open without a cache",
  async (kind) => {
    const namespace = crypto.randomUUID(),
      { right } = tab(namespace, failingLocks(Refuse[kind]));
    await right.acquire();
    expect(right.sole).toBe(false);
    const other = tab(namespace);
    await other.right.acquire();
    expect(other.right.sole).toBe(false);
    await right.release();
    await other.right.release();
    expect(await locksOf(namespace)).toEqual([]);
  },
);

test("a tab that cannot tell the caching one waits its time and stays out", async () => {
  const namespace = crypto.randomUUID(),
    first = tab(namespace),
    second = tab(namespace, failingLocks(Refuse.steal), 30);
  await first.right.acquire();
  await expect(second.right.acquire()).rejects.toBeInstanceOf(SavesInUse);
  expect(first.right.sole).toBe(true);
  await second.right.release();
  await first.right.release();
});

test("a tab that cannot get the shared lock never opens the saves", async () => {
  const refuses: Refusal = (...request) => Refuse.signal(...request) || Refuse.shared(...request),
    { right } = tab(crypto.randomUUID(), failingLocks(refuses));
  await expect(right.acquire()).rejects.toThrow("No locks here.");
  await right.release();
});

test("a caching tab that cannot get the shared lock drops its cache but lets nobody in", async () => {
  const namespace = crypto.randomUUID(),
    first = tab(namespace, failingLocks(Refuse.shared)),
    second = tab(namespace, navigator.locks, 50);
  await first.right.acquire();
  expect(first.right.sole).toBe(true);
  await expect(second.right.acquire()).rejects.toBeInstanceOf(SavesInUse);
  expect(first.events).toEqual(["lost"]);
  await second.right.release();
  await first.right.release();
  expect(await locksOf(namespace)).toEqual([]);
});
