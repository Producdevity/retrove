import { expect, test } from "vite-plus/test";
import { ConversionStream, mixChannels } from "./stream";
import { decodeFrames, encodeFrames, pcmLayout } from "./format";
import { description } from "./testing/fixture";

const layout = (rate: number, bits: number, channels = 1, float = false) => {
  const found = pcmLayout(description({ rate, channels, bits, float }));
  if (!found) throw new Error("layout rejected");
  return found;
};

test("signed 8, 16, 24 and 32-bit samples survive a round trip through the normalised range", () => {
  for (const bits of [8, 16, 24, 32]) {
    const format = layout(8000, bits),
      scale = 2 ** (bits - 1);
    const samples = Float64Array.of(0, 0.5, -0.5, -1, (scale - 1) / scale);
    const decoded = decodeFrames(format, encodeFrames(format, samples), samples.length);
    expect([...decoded]).toEqual([...samples]);
  }
});

test("encoding clamps, and float output keeps values unchanged", () => {
  const short = layout(8000, 16);
  expect([...decodeFrames(short, encodeFrames(short, Float64Array.of(2, -2)), 2)]).toEqual([
    32767 / 32768,
    -1,
  ]);
  const float = layout(8000, 32, 1, true);
  const decoded = decodeFrames(float, encodeFrames(float, Float64Array.of(0.25, 3)), 2);
  expect([...decoded]).toEqual([0.25, 3]);
});

test("planar layouts split channels into buffers", () => {
  const planar = pcmLayout(description({ rate: 8000, channels: 2, planar: true }));
  if (!planar) throw new Error("rejected");
  const buffers = encodeFrames(planar, Float64Array.of(0.5, -0.5, 0.25, -0.25));
  expect(buffers.map((buffer) => buffer.length)).toEqual([4, 4]);
  expect([...decodeFrames(planar, buffers, 2)]).toEqual([0.5, -0.5, 0.25, -0.25]);
});

test("layouts reject what the converter cannot do", () => {
  const bytes = description({ rate: 8000, channels: 1 });
  const view = new DataView(bytes.buffer);
  expect(pcmLayout(bytes)).toBeDefined();
  view.setUint32(12, view.getUint32(12, true) | 2, true);
  expect(pcmLayout(bytes)).toBeUndefined();
  expect(pcmLayout(description({ rate: 0, channels: 1 }))).toBeUndefined();
  expect(pcmLayout(description({ rate: 8000, channels: 9 }))).toBeUndefined();
  expect(pcmLayout(description({ rate: 8000, channels: 1, bits: 12 }))).toBeUndefined();
  expect(
    pcmLayout(description({ rate: 8000, channels: 1, bits: 16, float: true })),
  ).toBeUndefined();
});

test("mono is copied to both channels and stereo is averaged", () => {
  expect([...mixChannels(Float64Array.of(0.5, -1), 1, 2)]).toEqual([0.5, 0.5, -1, -1]);
  expect([...mixChannels(Float64Array.of(1, 0, 0.5, -0.5), 2, 1)]).toEqual([0.5, 0]);
});

test("a downsampling stream is continuous across pushes", () => {
  const stream = new ConversionStream(8, 4, 1, 1);
  const ramp = (from: number, count: number) =>
    Float64Array.from({ length: count }, (_, index) => from + index);
  stream.push(ramp(0, 3));
  expect(stream.missing(3)).toBe(2);
  expect([...stream.pull(8)]).toEqual([0, 2]);
  stream.push(ramp(3, 5));
  expect([...stream.pull(8)]).toEqual([4, 6]);
  expect(stream.heldFrames).toBe(0);
});

test("an upsampling stream interpolates and reset restarts the phase", () => {
  const stream = new ConversionStream(4, 8, 1, 1);
  stream.push(Float64Array.of(0, 4, 8));
  expect([...stream.pull(10)]).toEqual([0, 2, 4, 6, 8]);
  stream.reset();
  stream.push(Float64Array.of(10, 20));
  expect([...stream.pull(10)]).toEqual([10, 15, 20]);
});
