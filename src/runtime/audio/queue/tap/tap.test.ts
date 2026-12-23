import { expect, test } from "vite-plus/test";
import { QueueFunctions } from "../../toolbox/names";
import {
  shorts,
  toolboxGuest,
  type GuestProc,
  type ToolboxGuest,
} from "../../toolbox/testing/test-host";
import { queueFunctions } from "./functions";

const PRE = 1;
const SIPHON = 4;

async function queue(x: ToolboxGuest, channels = 1): Promise<number> {
  return x.out("AudioQueueNewOutput", x.describe({ channels }), 0, 0, 0, 0, 0);
}
async function enqueue(x: ToolboxGuest, id: number, ...values: number[]): Promise<void> {
  const buffer = await x.out("AudioQueueAllocateBuffer", id, values.length * 2);
  x.cpu.write(x.word(buffer + 4), shorts(...values));
  x.setWord(buffer + 8, values.length * 2);
  expect(await x.call("AudioQueueEnqueueBuffer", id, buffer, 0, 0)).toBe(0);
}
const floats = (x: ToolboxGuest, at: number, count: number) =>
  Array.from({ length: count }, (_, index) => x.view.getFloat32(at + index * 4, true));
const tap = (x: ToolboxGuest, id: number, flags: number, run: GuestProc) =>
  x.out("AudioQueueProcessingTapNew", id, x.proc(run), 9, flags, 0, 0);

test("the names that load on demand are what the module has", () => {
  expect(Object.keys(queueFunctions(toolboxGuest().host)).sort()).toEqual(
    [...QueueFunctions].sort(),
  );
});

test("a tap changes what the queue plays, once per buffer", async () => {
  const x = toolboxGuest(),
    id = await queue(x, 2),
    times: number[] = [];
  const handle = await tap(
    x,
    id,
    PRE,
    async (client = 0, tapId = 0, frames = 0, _, flags = 0, out = 0, list = 0) => {
      const time = x.words(0, 0, 0);
      expect(client).toBe(9);
      expect(
        await x.call("AudioQueueProcessingTapGetSourceAudio", tapId, frames, 0, flags, out, list),
      ).toBe(0);
      expect(await x.call("AudioQueueProcessingTapGetQueueTime", tapId, time, time + 8)).toBe(0);
      times.push(x.view.getFloat64(time, true), x.word(time + 8), x.word(flags));
      const left = x.word(list + 12);
      for (let frame = 0; frame < frames; frame++) x.view.setFloat32(left + frame * 4, 0.25, true);
    },
  );
  await enqueue(x, id, 1, 16384, 2, -16384);
  await enqueue(x, id, 3, 8192);
  await x.call("AudioQueueStart", id, 0);
  await x.threads.pump();
  expect(x.context.played.map(({ channels }) => channels.map((data) => [...data]))).toEqual([
    [
      [0.25, 0.25],
      [0.5, -0.5],
    ],
    [[0.25], [0.25]],
  ]);
  expect(times).toEqual([0, 2, 256, 2, 1, 0]);
  await x.call("AudioQueuePause", id);
  await x.call("AudioQueueStart", id, 0);
  await x.threads.pump();
  expect(times).toHaveLength(6);
  expect(x.context.played).toHaveLength(4);
  expect(await x.call("AudioQueueProcessingTapDispose", handle)).toBe(0);
  expect(await x.call("AudioQueueProcessingTapDispose", handle)).toBe(-66682);
});

test("a siphon sees the audio and cannot change it", async () => {
  const x = toolboxGuest(),
    id = await queue(x),
    seen: number[][] = [];
  await tap(
    x,
    id,
    PRE | SIPHON,
    async (_, tapId = 0, frames = 0, __, flags = 0, out = 0, list = 0) => {
      seen.push(floats(x, x.word(list + 12), frames));
      x.view.setFloat32(x.word(list + 12), 1, true);
      expect(
        await x.call("AudioQueueProcessingTapGetSourceAudio", tapId, 1, 0, flags, out, list),
      ).toBe(-66669);
    },
  );
  await enqueue(x, id, 16384, 8192);
  await x.call("AudioQueueStart", id, 0);
  await x.threads.pump();
  expect(seen).toEqual([[0.5, 0.25]]);
  expect([...(x.context.played[0]?.channels[0] ?? [])]).toEqual([0.5, 0.25]);
});

test("a queue takes one tap with one place in the chain", async () => {
  const x = toolboxGuest(),
    id = await queue(x),
    [maximum, format, out] = [x.words(0), x.alloc(40), x.words(0)];
  const create = (flags: number) =>
    x.call("AudioQueueProcessingTapNew", id, 4, 0, flags, maximum, format, out);
  expect(await create(0)).toBe(-66667);
  expect(await create(3)).toBe(-66667);
  expect(await create(2)).toBe(0);
  expect(await create(2)).toBe(-66670);
  expect(x.word(maximum)).toBe(4096);
  expect(x.format(format)).toMatchObject({ rate: 44100, bits: 32, channels: 1, frameBytes: 4 });
  expect(await x.call("AudioQueueProcessingTapGetQueueTime", x.word(out), format, 0)).toBe(-66669);
});

test("a tap that is disposed of keeps its memory until its callback ends", async () => {
  const x = toolboxGuest(),
    id = await queue(x);
  let memory = 0;
  await tap(x, id, PRE, async (_, tapId = 0, _frames, _stamp, _flags, _out, list = 0) => {
    memory = list;
    expect(await x.call("AudioQueueProcessingTapDispose", tapId)).toBe(0);
    expect(x.live.has(memory)).toBe(true);
  });
  await enqueue(x, id, 16384);
  await x.call("AudioQueueStart", id, 0);
  await x.threads.pump();
  expect(x.live.has(memory)).toBe(false);
  expect([...(x.context.played[0]?.channels[0] ?? [])]).toEqual([0.5]);
});

test("device times translate between samples and host time", async () => {
  const x = toolboxGuest(),
    id = await queue(x),
    now = x.alloc(64),
    out = x.alloc(64);
  expect(await x.call("AudioQueueDeviceGetCurrentTime", id, now)).toBe(0);
  expect([
    x.view.getFloat64(now, true),
    x.view.getFloat64(now + 16, true),
    x.word(now + 56),
  ]).toEqual([44100, 1, 7]);
  const host = x.view.getBigUint64(now + 8, true);
  x.setWord(now + 56, 1);
  x.view.setFloat64(now, 88200, true);
  x.setWord(out + 56, 2);
  expect(await x.call("AudioQueueDeviceTranslateTime", id, now, out)).toBe(0);
  const later = Number(x.view.getBigUint64(out + 8, true) - host) / 1e9;
  expect(later).toBeGreaterThanOrEqual(1);
  expect(later).toBeLessThan(1.5);
  expect(x.word(out + 56)).toBe(2);
  expect(await x.call("AudioQueueDeviceGetNearestStartTime", id, now, 0)).toBe(0);
  expect(x.view.getFloat64(now, true)).toBe(88200);
  x.view.setFloat64(now, 5, true);
  await x.call("AudioQueueDeviceGetNearestStartTime", id, now, 0);
  expect(x.view.getFloat64(now, true)).toBe(44100);
  x.setWord(now + 56, 0);
  expect(await x.call("AudioQueueDeviceTranslateTime", id, now, out)).toBe(-66682);
  expect(await x.call("AudioQueueDeviceGetCurrentTime", 99, now)).toBe(-66682);
});
