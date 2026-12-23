import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import type { MediaFixture } from "../../../../../tests/objc/media-fixture.mjs";
import { dispatchHarness } from "../../threads/dispatch-harness";
import { double, guestMedia, secondsAt, time, timeOf } from "../testing/test-host";

const YEAR = 365 * 86400;
const VERY_LONG = 256 * YEAR;
let now = 5000;
beforeEach(() => {
  now = 5000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

const hostClock = async (x: MediaFixture) => x.f("_CMClockGetHostTimeClock");
const timebase = async (x: MediaFixture) =>
  x.create("_CMTimebaseCreateWithMasterClock", 0, await hostClock(x));
const baseTime = (x: MediaFixture, base: number) => timeOf(x, "_CMTimebaseGetTime", base);
async function doubleOf(x: MediaFixture, name: string, ...args: number[]): Promise<number> {
  const bits: unknown = await x.f(name, ...args);
  if (typeof bits !== "bigint") throw new Error(`${name} returned no double.`);
  return new Float64Array(BigUint64Array.of(bits).buffer)[0] ?? NaN;
}

test("the host clock counts mach_absolute_time", async (t) => {
  const x = await guestMedia(t),
    clock = await hostClock(x);
  expect(await hostClock(x)).toBe(clock);
  expect(await timeOf(x, "_CMClockGetTime", clock)).toBe(5);
  expect(await x.f("_CVGetCurrentHostTime")).toBe(5_000_000_000n);
  expect(await doubleOf(x, "_CVGetHostClockFrequency")).toBe(1e9);
  expect(await x.f("_CMClockConvertHostTimeToSystemUnits", ...time(3, 2))).toBe(1_500_000_000n);
  expect(await timeOf(x, "_CMClockMakeHostTimeFromSystemUnits", 500_000_000)).toBe(0.5);
  const [own, reference] = [x.heap.zero(24), x.heap.zero(24)];
  expect(await x.status("_CMClockGetAnchorTime", clock, own, reference)).toBe(0);
  expect([secondsAt(x, own), secondsAt(x, reference)]).toEqual([5, 5]);
  const audio = await x.create("_CMAudioClockCreate", 0);
  expect(await x.f("_CMClockMightDrift", clock, audio)).toBe(1);
  expect(await x.f("_CMClockMightDrift", clock, clock)).toBe(0);
  await x.f("_CMClockInvalidate", audio);
  expect(await timeOf(x, "_CMClockGetTime", audio)).toBe(undefined);
  expect(await x.status("_CMClockGetAnchorTime", audio, own, reference)).toBe(-12746);
  expect(await x.f("_CFGetTypeID", clock)).toBe(await x.f("_CMClockGetTypeID"));
});

test("a timebase moves with its rate and keeps its time when that changes", async (t) => {
  const x = await guestMedia(t),
    clock = await hostClock(x),
    pool = Number(await x.f("_objc_autoreleasePoolPush")),
    base = await timebase(x);
  expect(x.retains(clock)).toBe(2);
  expect(await x.f("_CMTimebaseGetMaster", base)).toBe(clock);
  now += 1000;
  expect(await baseTime(x, base)).toBe(0);
  expect(await x.status("_CMTimebaseSetTime", base, ...time(20, 2))).toBe(0);
  expect(await x.status("_CMTimebaseSetRate", base, ...double(0.5))).toBe(0);
  now += 1000;
  expect(await baseTime(x, base)).toBe(10.5);
  await x.f("_CMTimebaseSetRate", base, ...double(-2));
  now += 1000;
  expect(await baseTime(x, base)).toBe(8.5);
  const [shown, rate] = [x.heap.zero(24), x.heap.zero(8)];
  expect(await x.status("_CMTimebaseGetTimeAndRate", base, shown, rate)).toBe(0);
  expect([secondsAt(x, shown), ...x.readWords(rate, 2)]).toEqual([8.5, ...double(-2)]);
  const anchor = [...time(100, 1), ...time(10, 1)];
  await x.f("_CMTimebaseSetRateAndAnchorTime", base, ...double(1), ...anchor);
  expect(await baseTime(x, base)).toBe(98);
  await x.f("_CMTimebaseSetAnchorTime", base, ...time(50, 1), ...time(8, 1));
  expect(await baseTime(x, base)).toBe(50);
  const out = x.heap.zero(24);
  await x.f("_CMTimebaseGetTimeWithTimeScale", out, base, 600, 1);
  expect(x.readWords(out, 3)).toEqual([30000, 0, 600]);
  const nowhere = [0, 0, 0, 0, 0, 0],
    infinite = [0, 0, 0, 5, 0, 0];
  for (const unusable of [nowhere, infinite])
    expect(await x.status("_CMTimebaseSetTime", base, ...unusable)).toBe(-12748);
  expect(await x.status("_CMTimebaseSetAnchorTime", base, ...time(9, 1), ...nowhere)).toBe(0);
  expect(await x.status("_CMTimebaseSetAnchorTime", base, ...nowhere, ...time(9, 1))).toBe(-12749);
  expect(await baseTime(x, base)).toBe(50);
  expect(await x.status("_CMTimebaseSetRate", 0, ...double(1))).toBe(-12748);
  await x.release(base);
  await x.f("_objc_autoreleasePoolPop", pool);
  expect(x.retains(clock)).toBe(1);
});

test("timebases drive timebases, and times convert between them", async (t) => {
  const x = await guestMedia(t),
    clock = await hostClock(x),
    pool = Number(await x.f("_objc_autoreleasePoolPush")),
    parent = await timebase(x),
    child = await x.create("_CMTimebaseCreateWithMasterTimebase", 0, parent);
  await x.f("_CMTimebaseSetRate", parent, ...double(2));
  await x.f("_CMTimebaseSetRate", child, ...double(3));
  now += 1000;
  expect([await baseTime(x, parent), await baseTime(x, child)]).toEqual([2, 6]);
  expect(await doubleOf(x, "_CMTimebaseGetEffectiveRate", child)).toBe(6);
  expect(await doubleOf(x, "_CMSyncGetRelativeRate", child, clock)).toBe(6);
  expect(await doubleOf(x, "_CMSyncGetRelativeRate", clock, child)).toBeCloseTo(1 / 6);
  expect(await timeOf(x, "_CMSyncConvertTime", ...time(12, 1), child, clock)).toBeCloseTo(7);
  expect(await timeOf(x, "_CMSyncConvertTime", ...time(7, 1), clock, child)).toBeCloseTo(12);
  expect(await x.f("_CMTimebaseGetMasterTimebase", child)).toBe(parent);
  expect(await x.f("_CMTimebaseGetMasterClock", child)).toBe(0);
  expect(await x.f("_CMTimebaseGetUltimateMasterClock", child)).toBe(clock);
  expect(await x.status("_CMTimebaseSetMasterTimebase", parent, child)).toBe(-12749);
  expect(await x.status("_CMTimebaseSetMasterClock", child, clock)).toBe(0);
  now += 1000;
  expect(await baseTime(x, child)).toBe(9);
  await x.f("_objc_autoreleasePoolPop", pool);
  expect(x.retains(parent)).toBe(1);
  await x.f("_CMTimebaseSetRate", parent, ...double(0));
  expect(await timeOf(x, "_CMSyncConvertTime", ...time(1, 1), parent, clock)).toBe(undefined);
  expect(await x.f("_CMSyncMightDrift", child, await x.create("_CMAudioClockCreate", 0))).toBe(1);
});

test("observers hear of rate changes and jumps", async (t) => {
  const x = await guestMedia(t),
    parent = await timebase(x),
    child = await x.create("_CMTimebaseCreateWithMasterTimebase", 0, parent),
    heard: string[] = [];
  await x.f("_CMTimebaseSetRate", child, ...double(1));
  const center = await x.f("_CFNotificationCenterGetLocalCenter");
  for (const name of ["EffectiveRateChanged", "TimeJumped"]) {
    const note = x.callback((_center, _observer, _name, object) => {
      heard.push(`${object === child ? "child" : "parent"} ${name}`);
      return 0;
    });
    const constant = x.constant(`kCMTimebaseNotification_${name}`);
    await x.f("_CFNotificationCenterAddObserver", center, 1, note, constant, 0, 4);
  }
  await x.f("_CMTimebaseSetRate", parent, ...double(1));
  expect(heard.splice(0)).toEqual(["parent EffectiveRateChanged", "child EffectiveRateChanged"]);
  await x.f("_CMTimebaseSetTime", child, ...time(1, 1));
  expect(heard).toEqual(["child TimeJumped"]);
  expect(await x.status("_CMTimebaseNotificationBarrier", parent)).toBe(0);
});

/** The seconds until a run loop timer fires. */
async function wait(x: MediaFixture, timer: number): Promise<number> {
  const date = await x.send(timer, "fireDate"),
    bits: unknown = await x.send(date, "timeIntervalSinceNow");
  if (typeof bits !== "bigint") throw new Error("No fire date.");
  return new Float64Array(BigUint64Array.of(bits).buffer)[0] ?? NaN;
}

test("run loop timers fire at times of the timebase", async (t) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  t.onTestFinished(() => void vi.useRealTimers());
  const x = await guestMedia(t),
    base = await timebase(x),
    loop = await x.f("_CFRunLoopGetCurrent"),
    fired = x.callback(() => 0);
  const make = (interval: number) => {
    const times = [...double(VERY_LONG), ...double(interval)];
    return x.f("_CFRunLoopTimerCreate", 0, ...times, 0, 0, fired, 0);
  };
  const timer = await make(VERY_LONG),
    held = x.retains(timer);
  expect(await x.status("_CMTimebaseAddTimer", base, await make(1), loop)).toBe(-12751);
  expect(await x.status("_CMTimebaseAddTimer", base, base, loop)).toBe(-12749);
  expect(await x.status("_CMTimebaseAddTimer", base, timer, loop)).toBe(0);
  expect(x.retains(timer)).toBe(held + 1);
  await x.f("_CMTimebaseSetTimerNextFireTime", base, timer, ...time(10, 1), 0);
  expect(await wait(x, timer)).toBeGreaterThan(YEAR);
  await x.f("_CMTimebaseSetRate", base, ...double(2));
  expect(await wait(x, timer)).toBeCloseTo(5);
  now += 1000;
  await x.f("_CMTimebaseSetRate", base, ...double(4));
  expect(await wait(x, timer)).toBeCloseTo(2);
  await x.f("_CMTimebaseSetTime", base, ...time(30, 1));
  expect(await wait(x, timer)).toBeCloseTo(0);
  now += 1;
  await x.f("_CMTimebaseSetTime", base, ...time(0, 1));
  expect(await wait(x, timer)).toBeLessThanOrEqual(0);
  await x.f("_CMTimebaseSetTimerToFireImmediately", base, timer);
  expect(await wait(x, timer)).toBeCloseTo(0);
  expect(await x.status("_CMTimebaseRemoveTimer", base, timer)).toBe(0);
  expect(await x.status("_CMTimebaseRemoveTimer", base, timer)).toBe(-12749);
  expect(x.retains(timer)).toBe(held);
});

test("dispatch timer sources fire at times of the timebase", async (t) => {
  const x = await guestMedia(t),
    h = dispatchHarness(),
    base = await timebase(x);
  x.objc.setDispatch(h.dispatch);
  const type = h.data("__dispatch_source_type_timer"),
    source = Number(await h.call("_dispatch_source_create", type, 0, 0, h.mainQueue()));
  let fired = 0;
  const handler = h.block(() => ++fired);
  await h.call("_dispatch_source_set_event_handler", source, handler);
  await h.call("_dispatch_resume", source);
  const call = (name: string, ...args: number[]) =>
    x.status(`_CMTimebase${name}`, base, source, ...args);
  expect(await x.status("_CMTimebaseAddTimerDispatchSource", base, 0x1234)).toBe(-12749);
  expect(await call("AddTimerDispatchSource")).toBe(0);
  expect(await call("AddTimerDispatchSource")).toBe(-12749);
  expect(await call("SetTimerNextFireTime", ...time(1, 1))).toBe(-12749);
  expect(await call("SetTimerDispatchSourceNextFireTime", ...time(1, 1), 0)).toBe(0);
  now += 3000;
  await h.dispatch.pollMain();
  expect(fired).toBe(0);
  await x.f("_CMTimebaseSetRate", base, ...double(2));
  now += 499;
  await h.dispatch.pollMain();
  expect(fired).toBe(0);
  now += 2;
  await h.dispatch.pollMain();
  expect(fired).toBe(1);
  expect(await call("SetTimerDispatchSourceToFireImmediately")).toBe(0);
  await h.dispatch.pollMain();
  expect(fired).toBe(2);
  expect(await call("RemoveTimerDispatchSource")).toBe(0);
});
