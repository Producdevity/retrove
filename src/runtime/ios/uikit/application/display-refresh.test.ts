import { afterEach, expect, test, vi } from "vite-plus/test";
import { displayRefreshes, DISPLAY_INTERVAL_MS } from "./display-refresh";
class Visibility extends EventTarget {
  hidden = false;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
test("hiding a page wakes a pending animation frame and cancels its callback", async () => {
  const source = new Visibility(),
    cancel = vi.fn();
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  vi.spyOn(performance, "now").mockReturnValue(123);
  const refresh = displayRefreshes(undefined, source).next();
  source.hidden = true;
  source.dispatchEvent(new Event("visibilitychange"));
  await expect(refresh).resolves.toBe(123);
  expect(cancel).toHaveBeenCalledExactlyOnceWith(0);
  source.dispatchEvent(new Event("visibilitychange"));
  expect(cancel).toHaveBeenCalledTimes(1);
});
test("hidden pages sleep until visible and abort releases the pending wait", async () => {
  vi.useFakeTimers();
  const source = new Visibility();
  source.hidden = true;
  const controller = new AbortController(),
    reason = new Error("stopped");
  const refresh = displayRefreshes(controller.signal, source).next();
  const rejected = expect(refresh).rejects.toBe(reason);
  controller.abort(reason);
  await rejected;
  expect(vi.getTimerCount()).toBe(0);
  const next = displayRefreshes(undefined, source).next();
  expect(vi.getTimerCount()).toBe(0);
  source.hidden = false;
  source.dispatchEvent(new Event("visibilitychange"));
  await expect(next).resolves.toBeTypeOf("number");
  expect(vi.getTimerCount()).toBe(0);
});

test("visible pages without animation frames use the display timer", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", undefined);
  const next = displayRefreshes(undefined, new Visibility()).next();
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(DISPLAY_INTERVAL_MS);
  await expect(next).resolves.toBeTypeOf("number");
  expect(vi.getTimerCount()).toBe(0);
});

test("one set of listeners serves every wait until it is closed", async () => {
  const source = new Visibility(),
    frames: ((time: number) => void)[] = [],
    cancel = vi.fn(),
    stop = new AbortController(),
    listening = [vi.spyOn(source, "addEventListener"), vi.spyOn(stop.signal, "addEventListener")],
    leaving = vi.spyOn(source, "removeEventListener");
  vi.stubGlobal("requestAnimationFrame", (callback: (time: number) => void) =>
    frames.push(callback),
  );
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const refreshes = displayRefreshes(stop.signal, source);
  for (const time of [16, 32, 48]) {
    const refresh = refreshes.next();
    frames.at(-1)?.(time);
    await expect(refresh).resolves.toBe(time);
  }
  expect(new Set(frames).size).toBe(1);
  expect(cancel).not.toHaveBeenCalled();
  for (const added of listening) expect(added).toHaveBeenCalledTimes(1);
  void refreshes.next();
  expect(() => refreshes.next()).toThrow("awaited already");
  refreshes.close();
  expect(cancel).toHaveBeenCalledExactlyOnceWith(4);
  expect(leaving).toHaveBeenCalledTimes(1);
  stop.abort();
  expect(cancel).toHaveBeenCalledTimes(1);
});
