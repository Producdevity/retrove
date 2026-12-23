import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { fakeScheduling } from "../../toolbox/testing/callbacks";
import {
  double,
  fromSingle,
  fromWords,
  single,
  toolboxGuest,
  type GuestProc,
} from "../../toolbox/testing/test-host";

const INPUT = 1;
const [VOLUME, PAN] = [0, 2];
const BUS_COUNT = 11;

// Intervals count from the last delivery, so a slow machine must not move the clock.
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date", "performance"], now: 1000 }));
afterEach(() => void vi.useRealTimers());

async function guest() {
  const parts: { cpu?: ReturnType<typeof toolboxGuest>["cpu"] } = {};
  const memory = () => {
    if (!parts.cpu) throw new Error("no memory yet");
    return parts.cpu;
  };
  const later = fakeScheduling(memory),
    x = toolboxGuest(later.functions);
  parts.cpu = x.cpu;
  const mixer = await x.unit("aumx", "mcmx"),
    parameter = (id: number, bus = 0) => x.words(mixer, id, INPUT, bus),
    event = (type: number, id: number, scope = INPUT) => x.words(type, mixer, id, scope, 0);
  /** Runs what was scheduled, and returns how long each thing should have waited. */
  const run = async () => {
    const due = later.scheduled.splice(0);
    for (const entry of due) await entry.run(async (proc, args) => x.procs.get(proc)?.(...args));
    return due.map(({ delay }) => Math.round(delay * 100) / 100 + 0);
  };
  const set = (listener: number, object: number, at: number, value: number) =>
    x.call("AUParameterSet", listener, object, at, single(value), 0);
  const listener = (proc: GuestProc, interval = 0) =>
    x.out("AUListenerCreate", x.proc(proc), 5, 6, 7, single(interval));
  const eventListener = (proc: GuestProc, granularity = 0) =>
    x.out("AUEventListenerCreate", x.proc(proc), 5, 6, 7, single(0), single(granularity));
  return { ...x, mixer, parameter, event, run, set, listener, eventListener, later };
}

test("setting a parameter tells the other listeners its latest value, once per interval", async () => {
  const x = await guest(),
    heard: unknown[] = [];
  const listener = await x.listener((user, object, at = 0, value = 0) => {
    heard.push([user, object, x.word(at + 4), x.word(at + 12), fromSingle(value)]);
  }, 0.5);
  const volume = x.parameter(VOLUME);
  expect(await x.call("AUListenerAddParameter", listener, 21, volume)).toBe(0);
  expect(await x.call("AUListenerAddParameter", listener, 22, volume)).toBe(0);
  expect(await x.set(0, 0, volume, 0.5)).toBe(0);
  expect(await x.set(0, 0, volume, 0.25)).toBe(0);
  expect(heard).toEqual([]);
  expect(x.later.scheduled[0]?.where).toEqual([6, 7]);
  expect(await x.run()).toEqual([0]);
  expect(heard).toEqual([
    [5, 21, VOLUME, 0, 0.25],
    [5, 22, VOLUME, 0, 0.25],
  ]);

  heard.length = 0;
  await x.set(listener, 21, volume, 1);
  expect(await x.run()).toEqual([0.5]);
  expect(heard).toEqual([[5, 22, VOLUME, 0, 1]]);
  await x.set(listener, 0, volume, 0);
  expect(await x.run()).toEqual([]);
  expect(await x.set(0, 0, x.parameter(77), 0)).toBe(-10878);
});

test("a change of any parameter concerns all listeners of the unit", async () => {
  const x = await guest(),
    heard: number[] = [];
  const listener = await x.listener((_, object = 0) => void heard.push(object));
  await x.call("AUListenerAddParameter", listener, 1, x.parameter(VOLUME));
  await x.call("AUListenerAddParameter", listener, 2, x.parameter(PAN, 1));
  await x.call("AUParameterListenerNotify", 0, 0, x.parameter(-1));
  await x.run();
  expect(heard).toEqual([1, 2]);
  expect(await x.call("AUListenerRemoveParameter", listener, 1, x.parameter(VOLUME))).toBe(0);
  expect(await x.call("AUListenerRemoveParameter", listener, 1, x.parameter(VOLUME))).toBe(-50);
  await x.call("AUParameterListenerNotify", 0, 0, x.parameter(-1));
  expect(await x.call("AUListenerDispose", listener)).toBe(0);
  await x.run();
  expect(heard).toEqual([1, 2]);
  expect(await x.call("AUListenerDispose", listener)).toBe(-50);
});

test("an event listener hears values, gestures and properties in order with their times", async () => {
  const x = await guest(),
    heard: unknown[] = [];
  const listener = await x.eventListener((_, object, at = 0, low = 0, high = 0, value = 0) => {
    heard.push([object, x.word(at), x.word(at + 8), fromSingle(value)]);
    expect(high * 2 ** 32 + low).toBeLessThanOrEqual(performance.now() * 1e6);
  });
  for (const event of [x.event(0, PAN), x.event(1, PAN), x.event(2, PAN), x.event(3, BUS_COUNT)])
    expect(await x.call("AUEventListenerAddEventType", listener, 3, event)).toBe(0);
  await x.call("AUEventListenerNotify", 0, 0, x.event(1, PAN));
  await x.set(0, 0, x.parameter(PAN), 0.5);
  await x.set(0, 0, x.parameter(PAN), -0.5);
  await x.call("AUEventListenerNotify", 0, 0, x.event(2, PAN));
  await x.call("AudioUnitSetProperty", x.mixer, BUS_COUNT, INPUT, 0, x.words(4), 4);
  await x.run();
  expect(heard).toEqual([
    [3, 1, PAN, 0],
    [3, 0, PAN, 0.5],
    [3, 0, PAN, -0.5],
    [3, 2, PAN, -0.5],
    [3, 3, BUS_COUNT, 0],
  ]);
  heard.length = 0;
  await x.call("AUEventListenerRemoveEventType", listener, 3, x.event(3, BUS_COUNT));
  await x.call("AudioUnitSetProperty", x.mixer, BUS_COUNT, INPUT, 0, x.words(8), 4);
  expect(await x.run()).toEqual([]);
});

test("events within the granularity become one", async () => {
  const x = await guest(),
    heard: number[] = [];
  const listener = await x.eventListener((...args) => void heard.push(fromSingle(args[5] ?? 0)), 5);
  await x.call("AUEventListenerAddEventType", listener, 3, x.event(0, VOLUME));
  await x.set(0, 0, x.parameter(VOLUME), 0.5);
  await x.set(0, 0, x.parameter(VOLUME), 0.25);
  await x.run();
  expect(heard).toEqual([0.25]);
});

test("a block listener is called on its dispatch queue", async () => {
  const x = await guest(),
    heard: number[][] = [],
    block = x.words(
      0,
      0,
      0,
      x.proc((...args) => void heard.push(args)),
    );
  const at = x.words(0);
  expect(await x.call("AUListenerCreateWithDispatchQueue", at, single(0), 44, block)).toBe(0);
  await x.call("AUListenerAddParameter", x.word(at), 9, x.parameter(VOLUME));
  await x.set(0, 0, x.parameter(VOLUME), 0.5);
  expect(x.later.scheduled[0]?.where).toEqual([44]);
  await x.run();
  expect(heard).toEqual([[block, 9, expect.any(Number), single(0.5)]]);
});

test("values convert between a parameter's range and a control, and to text", async () => {
  const x = await guest(),
    pan = x.parameter(PAN);
  const convert = async (name: string, value: number) =>
    fromSingle(await x.call(name, single(value), pan));
  expect(await convert("AUParameterValueFromLinear", 0.25)).toBe(-0.5);
  expect(await convert("AUParameterValueToLinear", 1)).toBe(1);
  const text = x.alloc(32);
  expect(await x.call("AUParameterFormatValue", ...double(0.12345), pan, text, 4)).toBe(text);
  expect(x.string(text)).toBe("0.123");
});

test("scheduled parameters reach the mixer", async () => {
  const x = await guest(),
    at = x.words(0);
  const events = x.words(
    ...[INPUT, 0, VOLUME, 1, 0, single(0.75), 0, 0],
    ...[INPUT, 1, VOLUME, 2, 0, 2312, single(0), single(1)],
  );
  expect(await x.call("AudioUnitScheduleParameters", x.mixer, events, 2)).toBe(0);
  const volume = async (bus: number) => {
    await x.call("AudioUnitGetParameter", x.mixer, VOLUME, INPUT, bus, at);
    return fromSingle(x.word(at));
  };
  expect([await volume(0), await volume(1)]).toEqual([0.75, 0.5]);
  const output = await x.unit("auou", "rioc");
  expect(await x.call("AudioUnitScheduleParameters", output, events, 1)).toBe(-10878);
  expect(fromWords(...double(1))).toBe(1);
});
