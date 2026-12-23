import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { shorts, toolboxGuest } from "./toolbox/testing/test-host";
import { queueFunctions } from "./queue/tap/functions";
import type { HostWait } from "../ios/objc/host";
import { tag } from "./files/audio-file-format";
import { CALLBACK_WAIT_MS } from "./audio-threads";

/** Threads that are in callbacks while another one ends the sound. */
const Thread = { Main: 1, Audio: 2, Other: 3 } as const;
const LOOP = 5;
const MODE = "kCFRunLoopDefaultMode";
const PRE_EFFECTS = 1;
const RUNNING = tag("aqrn");
const Scope = { Global: 0, Input: 1 } as const;
const Property = { Callback: 23, Buses: 11 } as const;
const RenderAction = { Before: 4, After: 8 } as const;
afterEach(() => vi.restoreAllMocks());

/** A callback that says it is there and stays until the test lets it go. */
function holding() {
  let leave = (): void => {};
  const inside = new Promise<void>((resolve) => {
    leave = resolve;
  });
  return { calls: 0, inside, leave };
}
const isWait = (value: unknown): value is HostWait =>
  typeof value === "object" && value !== null && "wait" in value;
function setup() {
  let thread: number = Thread.Main;
  const x = toolboxGuest({}, () => thread),
    taps = queueFunctions(x.host);
  const on = <T>(id: number, run: () => T): T => {
    const outer = thread;
    thread = id;
    try {
      return run();
    } finally {
      thread = outer;
    }
  };
  /** What a call on a thread returns: a status, or the wait it does first. */
  const waits = async (id: number, name: string, ...args: number[]): Promise<() => unknown> => {
    const result = await on(id, () => x.raw(name, ...args));
    return () => (isWait(result) ? on(id, () => result.wait()) : result);
  };
  /** Lets a callback of the audio thread go, which goes on as that thread. */
  const leave = async (held: ReturnType<typeof holding>, done: Promise<void>): Promise<void> => {
    thread = Thread.Audio;
    held.leave();
    await done;
    thread = Thread.Main;
  };
  const queue = (callback: number, loop = 0) =>
    x.out("AudioQueueNewOutput", x.describe({ channels: 1 }), callback, 0, loop, 0, 0);
  const enqueue = async (id: number, buffer: number) =>
    x.call("AudioQueueEnqueueBuffer", id, buffer, 0, 0);
  const filled = async (id: number): Promise<number> => {
    const buffer = await x.out("AudioQueueAllocateBuffer", id, 8);
    x.cpu.write(x.word(buffer + 4), shorts(1, 2, 3, 4));
    x.setWord(buffer + 8, 8);
    expect(await enqueue(id, buffer)).toBe(0);
    return buffer;
  };
  const source = x.queues.loopSource({ belongs: () => true, text: () => MODE });
  return {
    x,
    leave,
    taps,
    on,
    waits,
    queue,
    filled,
    enqueue,
    source,
    pump: () => on(Thread.Audio, () => x.threads.pump()),
  };
}

describe("an audio queue", () => {
  test("is not disposed of by its own thread while its run loop is in the last callback", async () => {
    const { x, source, queue, filled, pump } = setup(),
      held = holding(),
      id = await queue(
        x.proc(() => held.inside),
        LOOP,
      ),
      buffer = await filled(id);
    await x.call("AudioQueueStart", id, 0);
    await pump();
    expect(await x.call("AudioQueueDispose", id, 0)).toBe(0);
    x.context.finish();
    const last = source.pump(LOOP, MODE);
    await pump();
    expect(x.live.has(buffer)).toBe(true);
    expect(x.host.queues.open.has(id)).toBe(true);
    held.leave();
    await last;
    await pump();
    expect(x.live.has(buffer)).toBe(false);
    expect(x.threads.size).toBe(0);
  });

  test("waits for the second of two threads in its callbacks, whichever leaves first", async () => {
    for (const first of [0, 1]) {
      const { x, taps, on, waits, source, queue, filled, pump } = setup(),
        onLoop = holding(),
        inTap = holding(),
        id = await queue(
          x.proc(() => onLoop.inside),
          LOOP,
        ),
        out = x.words(0);
      await filled(id);
      await x.call("AudioQueueStart", id, 0);
      await pump();
      x.context.finish();
      const args = [id, x.proc(() => inTap.inside), 0, PRE_EFFECTS, 0, 0, out];
      expect(taps["_AudioQueueProcessingTapNew"]?.((index) => args[index] ?? 0)).toBe(0);
      const looping = on(Thread.Main, () => source.pump(LOOP, MODE));
      await filled(id);
      const tapping = pump();
      const [leaves, stays] = first ? [inTap, onLoop] : [onLoop, inTap],
        [left, stayed] = first ? [tapping, looping] : [looping, tapping];
      leaves.leave();
      await left;
      const stop = await waits(Thread.Other, "AudioQueueStop", id, 1);
      expect(stop()).toBeUndefined();
      stays.leave();
      await stayed;
      expect(stop()).toBe(0);
      expect((await waits(Thread.Other, "AudioQueueStop", id, 1))()).toBe(0);
    }
  });

  test("gives back no more buffers of a reset once another thread stopped it", async () => {
    const { x, on, waits, queue, filled } = setup(),
      held = holding();
    const id = await queue(x.proc(() => (held.calls++, held.inside)));
    await filled(id);
    await filled(id);
    const reset = on(Thread.Main, () => x.call("AudioQueueReset", id));
    const stop = await waits(Thread.Other, "AudioQueueStop", id, 1);
    expect(stop()).toBeUndefined();
    held.leave();
    await reset;
    expect(stop()).toBe(0);
    expect(held.calls).toBe(1);
  });

  test("keeps its buffers for a callback that outlives its disposal", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const { x, leave, waits, queue, filled, enqueue, pump } = setup(),
      held = holding(),
      id = await queue(x.proc(() => held.inside)),
      buffer = await filled(id);
    await x.call("AudioQueueStart", id, 0);
    await pump();
    x.context.finish();
    const calling = pump(),
      dispose = await waits(Thread.Main, "AudioQueueDispose", id, 1);
    expect(dispose()).toBeUndefined();
    now.mockReturnValue(1000 + CALLBACK_WAIT_MS);
    expect(dispose()).toBe(0);
    expect(x.live.has(buffer)).toBe(true);
    expect(await enqueue(id, buffer)).toBe(-66687);
    await leave(held, calling);
    expect(x.live.has(buffer)).toBe(false);
    expect(x.threads.size).toBe(0);
  });

  test("calls no listener that an earlier one removed, nor any after its disposal", async () => {
    const { x, queue, filled, pump } = setup(),
      heard: string[] = [];
    const id = await queue(0),
      second = x.proc(() => void heard.push("second")),
      third = x.proc(() => void heard.push("third"));
    const first = x.proc(async () => {
      heard.push("first");
      await x.call("AudioQueueRemovePropertyListener", id, RUNNING, second, 0);
      if (heard.length > 2) await x.call("AudioQueueDispose", id, 1);
    });
    for (const listener of [first, second, third])
      await x.call("AudioQueueAddPropertyListener", id, RUNNING, listener, 0);
    await filled(id);
    await x.call("AudioQueueStart", id, 0);
    await pump();
    expect(heard).toEqual(["first", "third"]);
    await x.call("AudioQueueStop", id, 1);
    await pump();
    expect(heard).toEqual(["first", "third", "first"]);
  });

  test("renders offline into a buffer that stays until the render ends", async () => {
    const { x, queue, filled } = setup(),
      seen: boolean[] = [];
    const id = await queue(
      x.proc(async () => {
        await x.call("AudioQueueDispose", id, 1);
        seen.push(x.live.has(target));
      }),
    );
    const target = await x.out("AudioQueueAllocateBuffer", id, 16);
    await filled(id);
    await filled(id);
    await x.call("AudioQueueSetOfflineRenderFormat", id, x.describe({ channels: 1 }), 0);
    await x.call("AudioQueueStart", id, 0);
    expect(await x.call("AudioQueueOfflineRender", id, 0, target, 8)).toBe(0);
    expect(seen).toEqual([true]);
    expect(x.word(target + 8)).toBe(8);
    expect(x.live.has(target)).toBe(false);
  });
});

describe("an audio unit", () => {
  /** A playing unit whose render callback waits, with a notify before and after it. */
  async function rendering() {
    const kit = setup(),
      { x, pump } = kit,
      held = holding(),
      notified: number[] = [];
    const unit = await x.unit("auou", "rioc"),
      render = x.words(
        x.proc(() => (held.calls++, held.inside)),
        0,
      );
    await x.call("AudioUnitSetProperty", unit, Property.Callback, Scope.Input, 0, render, 8);
    await x.call(
      "AudioUnitAddRenderNotify",
      unit,
      x.proc((_, flags = 0) => void notified.push(x.word(flags))),
      0,
    );
    expect(await x.call("AudioUnitInitialize", unit)).toBe(0);
    expect(await x.call("AudioOutputUnitStart", unit)).toBe(0);
    return { ...kit, unit, held, notified, done: pump() };
  }
  test("stops at once and calls the app no more once a stop gave up waiting", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const { x, leave, waits, unit, held, notified, done, pump } = await rendering();
    const stop = await waits(Thread.Main, "AudioOutputUnitStop", unit);
    expect(stop()).toBeUndefined();
    now.mockReturnValue(1000 + CALLBACK_WAIT_MS);
    // The thread then makes the call again.
    expect(stop()).toBe(unit);
    expect((await waits(Thread.Main, "AudioOutputUnitStop", unit))()).toBe(0);
    await leave(held, done);
    await pump();
    expect(held.calls).toBe(1);
    expect(notified).toEqual([RenderAction.Before]);
    expect(x.context.played).toEqual([]);
  });
  test("plays on when it starts again before that callback ended", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const { x, leave, waits, unit, held, done, pump } = await rendering();
    await waits(Thread.Main, "AudioOutputUnitStop", unit);
    now.mockReturnValue(1000 + CALLBACK_WAIT_MS);
    await waits(Thread.Main, "AudioOutputUnitStop", unit);
    expect(await x.call("AudioOutputUnitStart", unit)).toBe(0);
    await leave(held, done);
    expect(x.context.played).toEqual([]);
    await pump();
    expect(held.calls).toBeGreaterThan(1);
    expect(x.context.played.length).toBeGreaterThan(0);
  });
  test("keeps the memory of a callback that outlives its disposal", async () => {
    const { x, leave, waits, unit, held, done } = await rendering(),
      before = x.live.size;
    const dispose = await waits(Thread.Main, "AudioComponentInstanceDispose", unit);
    expect(dispose()).toBeUndefined();
    expect(x.live.size).toBe(before);
    await leave(held, done);
    expect(dispose()).toBe(0);
    expect(x.live.size).toBe(before - 1);
    expect(x.threads.size).toBe(0);
  });
  test("is heard no more when the session ends while it renders", async () => {
    const { x, leave, on, held, done } = await rendering();
    expect(on(Thread.Main, () => x.audio.setSessionActive(false))).toBe(0);
    await leave(held, done);
    expect(held.calls).toBe(1);
    expect(x.context.played).toEqual([]);
  });
});

test("a graph disposed of inside a callback of its mixer calls no further input", async () => {
  /** What is left in memory after an app that disposes of its graph there, or not until later. */
  const left = async (inside: boolean): Promise<number> => {
    const x = toolboxGuest(),
      graph = await x.out("NewAUGraph"),
      io = await x.out("AUGraphAddNode", graph, x.description("auou", "rioc")),
      mixer = await x.out("AUGraphAddNode", graph, x.description("aumx", "mcmx")),
      heard: number[] = [];
    const input = x.proc(async (bus = 0) => {
      heard.push(bus);
      if (inside) expect(await x.call("DisposeAUGraph", graph)).toBe(0);
    });
    await x.call("AUGraphOpen", graph);
    await x.call("AUGraphConnectNodeInput", graph, mixer, 0, io, 0);
    for (const bus of [0, 1])
      await x.call("AUGraphSetNodeInputCallback", graph, mixer, bus, x.words(input, bus));
    expect(await x.call("AUGraphInitialize", graph)).toBe(0);
    expect(await x.call("AUGraphStart", graph)).toBe(0);
    await x.threads.pump();
    if (!inside) expect(await x.call("DisposeAUGraph", graph)).toBe(0);
    expect(heard.slice(0, 2)).toEqual(inside ? [0] : [0, 1]);
    expect(x.context.played.length > 0).toBe(!inside);
    expect(x.threads.size).toBe(0);
    return x.live.size;
  };
  expect(await left(true)).toBe(await left(false));
});
