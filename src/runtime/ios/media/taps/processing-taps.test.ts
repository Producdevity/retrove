import { expect, test, vi } from "vite-plus/test";
import { streamDescription } from "../../../audio/files/audio-file-format";
import { ZERO_TIME } from "../time/rational";
import { guestMedia, secondsAt } from "../testing/test-host";
import { ProcessingTaps } from "./processing-taps";
import type { TapAudio } from "./processing-taps";

const FLOAT_PLANAR = {
  format: 0x6c70636d,
  rate: 44100,
  flags: 0x29,
  packetBytes: 4,
  packetFrames: 1,
  frameBytes: 4,
  channels: 2,
  bits: 32,
};
const floats = (...values: number[]): Uint8Array =>
  new Uint8Array(Float32Array.from(values).buffer);
const values = (bytes: Uint8Array): number[] => [...new Float32Array(bytes.slice().buffer)];
const creations = vi.spyOn(ProcessingTaps.prototype, "create");
/** The host side of the taps that the guest made last. */
function hostTaps(): ProcessingTaps {
  const taps = creations.mock.contexts.at(-1);
  if (!(taps instanceof ProcessingTaps)) throw new Error("No tap was made.");
  return taps;
}

test("a tap keeps storage, sees its formats, and changes the source audio", async (t) => {
  const x = await guestMedia(t);
  const calls: string[] = [];
  const init = x.callback((tap, info, storage = 0) => {
      calls.push(`init ${info}`);
      x.write(storage, 0x77);
      return tap;
    }),
    finalize = x.callback(async (tap = 0) => {
      calls.push(`finalize ${await x.f("_MTAudioProcessingTapGetStorage", tap)}`);
      return 0;
    }),
    prepare = x.callback((_tap, frames, description = 0) => {
      expect(x.get(description, 40)).toEqual([...streamDescription(FLOAT_PLANAR)]);
      calls.push(`prepare ${frames}`);
      return 0;
    }),
    unprepare = x.callback(() => {
      calls.push("unprepare");
      return 0;
    });
  const range = x.heap.zero(48),
    [given, sourceFlags] = [x.words(0), x.words(0)];
  const process = x.callback(
    async (tap = 0, frames = 0, flags, list = 0, out = 0, outFlags = 0) => {
      calls.push(`process ${frames} ${flags}`);
      const status = await x.status(
        "_MTAudioProcessingTapGetSourceAudio",
        ...[tap, frames, list, sourceFlags, range, given],
      );
      if (status) {
        calls.push(`error ${status}`);
        return 0;
      }
      const data = x.read(list + 12),
        loud = values(Uint8Array.from(x.get(data, x.read(given) * 4))).map((value) => value * 2);
      x.cpu.write(data, floats(...loud));
      x.write(out, x.read(given));
      x.write(outFlags, x.read(sourceFlags));
      return 0;
    },
  );
  const table = x.words(0, 5, init, finalize, prepare, unprepare, process),
    tap = await x.create("_MTAudioProcessingTapCreate", 0, table, 1),
    taps = hostTaps();
  expect(await x.f("_MTAudioProcessingTapGetStorage", tap)).toBe(0x77);
  expect(await x.f("_CFGetTypeID", tap)).toBe(await x.f("_MTAudioProcessingTapGetTypeID"));
  const source = (frames: number): TapAudio => ({
    frames: Math.min(frames, 2),
    buffers: [floats(0.25, 0.5), floats(1, -1)],
    flags: 0x200,
    range: { start: ZERO_TIME, duration: ZERO_TIME },
  });
  expect(await taps.process(tap, 3, source)).toBe(undefined);
  expect(await taps.prepare(tap, FLOAT_PLANAR, 4)).toBe(true);
  const made = await taps.process(tap, 9, source, 0x100);
  expect(made?.frames).toBe(2);
  expect(made?.flags).toBe(0x200);
  expect(made?.buffers.map((bytes) => values(bytes))).toEqual([
    [0.5, 1],
    [1, -1],
  ]);
  expect(secondsAt(x, range)).toBe(0);
  const list = x.words(2, 1, 16, 0, 1, 16, 0);
  expect(
    await x.status("_MTAudioProcessingTapGetSourceAudio", tap, 1, list, 0, 0, 0),
    "only the process callback may ask",
  ).toBe(-12780);
  expect((await taps.process(tap, 1, () => -50))?.frames).toBe(0);
  await x.release(tap);
  expect(calls).toEqual([
    "init 5",
    "prepare 4",
    "process 4 256",
    "process 1 0",
    "error -50",
    "unprepare",
    "finalize 119",
  ]);
});

test("a tap that is unprepared during its process callback keeps the memory until then", async (t) => {
  const x = await guestMedia(t);
  let taps: ProcessingTaps | undefined,
    memory = 0,
    ends = 0;
  const unprepare = x.callback(async (tap = 0) => {
      ends++;
      await taps?.unprepare(tap);
      return 0;
    }),
    process = x.callback(async (tap = 0, frames, _flags, list = 0, out = 0) => {
      memory = list;
      await taps?.unprepare(tap);
      expect(x.heap.live.has(list)).toBe(true);
      x.write(out, frames ?? 0);
      return 0;
    });
  const tap = await x.create(
    "_MTAudioProcessingTapCreate",
    ...[0, x.words(0, 0, 0, 0, 0, unprepare, process), 1],
  );
  taps = hostTaps();
  await taps.prepare(tap, FLOAT_PLANAR, 4);
  expect((await taps.process(tap, 2, () => 0))?.frames).toBe(2);
  expect(x.heap.live.has(memory)).toBe(false);
  expect(ends).toBe(1);
});

test("a process callback that fails after it unprepared its tap leaves no memory behind", async (t) => {
  const x = await guestMedia(t);
  let taps: ProcessingTaps | undefined,
    memory = 0;
  const process = x.callback(async (tap = 0, _frames, _flags, list = 0) => {
    memory = list;
    await taps?.unprepare(tap);
    throw new Error("the thread ended");
  });
  const table = x.words(0, 0, 0, 0, 0, 0, process),
    tap = await x.create("_MTAudioProcessingTapCreate", 0, table, 1);
  taps = hostTaps();
  await taps.prepare(tap, FLOAT_PLANAR, 4);
  await expect(taps.process(tap, 2, () => 0)).rejects.toThrow("the thread ended");
  expect(memory).toBeGreaterThan(0);
  expect(x.heap.live.has(memory)).toBe(false);
});

test("a tap needs a process callback, one place in the chain, and version 0", async (t) => {
  const x = await guestMedia(t),
    process = x.callback(() => 0);
  const make = (flags: number, ...callbacks: number[]) =>
    x.create("_MTAudioProcessingTapCreate", 0, x.words(...callbacks), flags);
  expect(await make(1, 0, 0, 0, 0, 0, 0, 0)).toBe(-12780);
  expect(await make(3, 0, 0, 0, 0, 0, 0, process)).toBe(-12780);
  expect(await make(1, 1, 0, 0, 0, 0, 0, process)).toBe(-12780);
  const tap = await make(2, 0, 0, 0, 0, 0, 0, process),
    taps = hostTaps();
  expect(tap).toBeGreaterThan(0);
  expect(taps.isPostEffects(tap)).toBe(true);
});

test("media types have names", async (t) => {
  const x = await guestMedia(t),
    name = async (kind: string, ...codes: number[]) => {
      const text = await x.f(`_MTCopyLocalizedNameForMedia${kind}`, ...codes);
      return text ? x.text(text) : "";
    };
  expect(await name("Type", 0x76696465)).toBe("Video");
  expect(await name("SubType", 0x736f756e, 0x61616320)).toBe("MPEG-4 AAC");
  expect(await name("SubType", 0x76696465, 0x61616320)).toBe("");
});
