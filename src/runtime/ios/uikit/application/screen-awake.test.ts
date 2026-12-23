import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { ScreenAwake } from "./screen-awake";

const MINUTE = 60_000;
class Page extends EventTarget {
  hidden = false;
  show(visible: boolean): void {
    this.hidden = !visible;
    this.dispatchEvent(new Event("visibilitychange"));
  }
}
class Lock extends EventTarget {
  released = false;
  readonly release = vi.fn(async () => this.end());
  /** The browser lets go, as it also does when the page is hidden. */
  end(): void {
    if (this.released) return;
    this.released = true;
    this.dispatchEvent(new Event("release"));
  }
}
function fixture() {
  const page = new Page(),
    locks: Lock[] = [],
    diagnostic = vi.fn();
  const request = vi.fn(async (_type: "screen") => {
    if (page.hidden) throw new DOMException("Hidden", "NotAllowedError");
    const lock = new Lock();
    locks.push(lock);
    return lock;
  });
  const awake = new ScreenAwake({ wakeLock: { request } }, page, diagnostic);
  const held = () => locks.filter(({ released }) => !released).length;
  const show = (visible: boolean) => {
    if (!visible) for (const lock of locks) lock.end();
    page.show(visible);
  };
  return { page, locks, diagnostic, request, awake, held, show };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const refused = () => new DOMException("Battery", "NotAllowedError");

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

test("the screen stays on only while the app disables the idle timer", async () => {
  const { awake, request, held } = fixture();
  awake.start();
  await settle();
  expect(request).not.toHaveBeenCalled();
  awake.idleTimerDisabled = true;
  await settle();
  expect(request).toHaveBeenCalledWith("screen");
  awake.idleTimerDisabled = true;
  await settle();
  expect([held(), request.mock.calls.length]).toEqual([1, 1]);
  awake.idleTimerDisabled = false;
  await settle();
  expect(held()).toBe(0);
});

test("an app that asks before it runs gets the lock at its start", async () => {
  const { awake, request, held } = fixture();
  awake.idleTimerDisabled = true;
  await settle();
  expect(request).not.toHaveBeenCalled();
  awake.start();
  await settle();
  expect(held()).toBe(1);
});

test("a controller keeps the screen on until minutes after its last input", async () => {
  const { awake, request, held } = fixture();
  awake.start();
  awake.controllerUsed();
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  awake.controllerUsed();
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  expect([held(), request.mock.calls.length]).toEqual([1, 1]);
  await vi.advanceTimersByTimeAsync(MINUTE + 1);
  expect(held()).toBe(0);
  awake.controllerUsed();
  awake.idleTimerDisabled = true;
  await vi.advanceTimersByTimeAsync(4 * MINUTE);
  expect(held()).toBe(1);
});

test("a hidden page asks again when it is shown", async () => {
  const { awake, request, held, show, diagnostic } = fixture();
  awake.start();
  awake.idleTimerDisabled = true;
  await settle();
  show(false);
  await settle();
  expect([held(), request.mock.calls.length]).toEqual([0, 1]);
  show(true);
  await settle();
  expect([held(), request.mock.calls.length]).toEqual([1, 2]);
  show(false);
  awake.idleTimerDisabled = false;
  show(true);
  await settle();
  expect([held(), request.mock.calls.length]).toEqual([0, 2]);
  expect(diagnostic).not.toHaveBeenCalled();
});

test("a page hidden and shown during a request asks again without a report", async () => {
  const { awake, request, held, page, diagnostic } = fixture();
  let refuse = (_error: Error) => {};
  request.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
  awake.start();
  awake.idleTimerDisabled = true;
  page.show(false);
  page.show(true);
  expect(request).toHaveBeenCalledTimes(1);
  refuse(refused());
  await settle();
  expect(held()).toBe(1);
  expect(diagnostic).not.toHaveBeenCalled();
});

test("a refused request is logged once and repeated on a gesture, not on every one", async () => {
  const { awake, request, held, page, diagnostic } = fixture();
  request.mockRejectedValue(refused());
  awake.start();
  awake.idleTimerDisabled = true;
  await settle();
  expect(request).toHaveBeenCalledTimes(1);
  const tap = async () => {
    page.dispatchEvent(new Event("pointerup"));
    await settle();
  };
  await tap();
  await tap();
  expect(request).toHaveBeenCalledTimes(2);
  expect(diagnostic).toHaveBeenCalledTimes(1);
  request.mockResolvedValue(new Lock());
  await vi.advanceTimersByTimeAsync(5000);
  await tap();
  await vi.advanceTimersByTimeAsync(5000);
  await tap();
  expect(request).toHaveBeenCalledTimes(3);
  expect(held()).toBe(0);
});

test("an app that disables the idle timer in every frame does not repeat a refused request", async () => {
  const { awake, request } = fixture();
  request.mockRejectedValue(refused());
  awake.start();
  for (let frame = 0; frame < 100; frame++) {
    awake.idleTimerDisabled = true;
    await settle();
  }
  expect(request).toHaveBeenCalledTimes(1);
});

test("a lock the browser takes away in view comes back with a gesture", async () => {
  const { awake, locks, request, held, page } = fixture();
  awake.start();
  awake.idleTimerDisabled = true;
  await settle();
  locks[0]?.end();
  await settle();
  expect(request).toHaveBeenCalledTimes(1);
  page.dispatchEvent(new Event("keydown"));
  await settle();
  expect(held()).toBe(1);
});

test("a browser without the API, or one that throws, does not disturb the app", async () => {
  const diagnostic = vi.fn();
  for (const navigator of [
    undefined,
    {},
    {
      wakeLock: {
        request: () => {
          throw refused();
        },
      },
    },
  ]) {
    diagnostic.mockClear();
    const awake = new ScreenAwake(navigator, new Page(), diagnostic);
    awake.start();
    for (const disabled of [true, false, true]) awake.idleTimerDisabled = disabled;
    awake.controllerUsed();
    await settle();
    expect(awake.idleTimerDisabled).toBe(true);
    expect(diagnostic).toHaveBeenCalledTimes(1);
    awake.close();
  }
});

test("closing lets go, also of a lock that is still on its way", async () => {
  const { awake, request, held, page } = fixture();
  awake.start();
  awake.idleTimerDisabled = true;
  awake.close();
  await settle();
  expect([held(), request.mock.calls.length]).toEqual([0, 1]);
  awake.controllerUsed();
  awake.idleTimerDisabled = true;
  page.show(false);
  page.show(true);
  await vi.advanceTimersByTimeAsync(4 * MINUTE);
  expect(request).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

test("two games on a page do not take each other's lock", async () => {
  const { awake, page, locks, held } = fixture(),
    lock = new Lock();
  const other = new ScreenAwake({ wakeLock: { request: async () => lock } }, page, vi.fn());
  for (const game of [awake, other]) {
    game.start();
    game.idleTimerDisabled = true;
  }
  await settle();
  awake.close();
  await settle();
  expect([held(), locks.length, lock.released]).toEqual([0, 1, false]);
});
