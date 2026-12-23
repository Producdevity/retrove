import { expect, test } from "vite-plus/test";
import { CacheRight } from "./cache-right";
import { SaveDatabase } from "./names";

function tab(namespace: string) {
  const events: string[] = [];
  const right = new CacheRight(navigator.locks, namespace, () => events.push("lost"));
  return { right, events };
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
  const acquired = right.acquire();
  await right.release();
  await acquired;
  expect(right.sole).toBe(false);
  await right.release();
  const { held = [], pending = [] } = await navigator.locks.query();
  expect([...held, ...pending].filter(({ name }) => name?.endsWith(namespace))).toEqual([]);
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
