import { expect, test } from "vite-plus/test";
import { Address, GUEST_PROC } from "./testing/fixture";
import {
  BAD_USER_STATUS,
  BUFFER_SIZE_AT,
  MONO_16,
  USER_DATA,
  WORD,
  converterFor,
  fill,
  getInt16,
  serveRamp,
} from "./testing/helpers";

test("FillComplexBuffer downsamples 44100 to 22050 from a callback delivering 7 frames at a time", async () => {
  const { x, ref } = converterFor(MONO_16, { ...MONO_16, rate: 22050 });
  const requests = serveRamp(x, 7, 100);
  const first = await fill(x, ref, 20);
  expect(first).toEqual({ status: 0, frames: 20 });
  expect(getInt16(x, Address.Output, 20)).toEqual(
    Array.from({ length: 20 }, (_, k) => 2 * k * 100),
  );
  expect(x.word(Address.OutputList + WORD + BUFFER_SIZE_AT - WORD)).toBe(40);
  expect(requests[0]).toBe(39);
  const second = await fill(x, ref, 10);
  expect(second.frames).toBe(10);
  expect(getInt16(x, Address.Output, 10)).toEqual(
    Array.from({ length: 10 }, (_, k) => 2 * (k + 20) * 100),
  );
  expect(x.live.size).toBe(0);
});

test("FillComplexBuffer keeps input the callback delivered beyond the request", async () => {
  const { x, ref } = converterFor(MONO_16, { ...MONO_16, rate: 22050 });
  const requests = serveRamp(x, 64, 64);
  expect((await fill(x, ref, 4)).frames).toBe(4);
  expect(requests).toHaveLength(1);
  expect((await fill(x, ref, 4)).frames).toBe(4);
  expect(requests).toHaveLength(1);
  expect(getInt16(x, Address.Output, 4)).toEqual([800, 1000, 1200, 1400]);
});

test("FillComplexBuffer upsamples 22050 to 44100 and stops when the callback has no more input", async () => {
  const { x, ref } = converterFor({ ...MONO_16, rate: 22050 }, MONO_16);
  serveRamp(x, 5, 20);
  const result = await fill(x, ref, 1000);
  expect(result).toEqual({ status: 0, frames: 39 });
  expect(getInt16(x, Address.Output, 6)).toEqual([0, 50, 100, 150, 200, 250]);
  expect(getInt16(x, Address.Output + 38 * 2, 1)).toEqual([1900]);
});

test("a callback error ends the conversion with the frames produced so far", async () => {
  const { x, ref } = converterFor(MONO_16, MONO_16);
  serveRamp(x, 6, 100, 2);
  const result = await fill(x, ref, 50);
  expect(result).toEqual({ status: BAD_USER_STATUS, frames: 12 });
  expect(getInt16(x, Address.Output, 12)).toEqual(Array.from({ length: 12 }, (_, k) => k * 100));
});

test("Reset restarts the converter at the beginning of a stream", async () => {
  const { x, ref } = converterFor(MONO_16, { ...MONO_16, rate: 22050 });
  serveRamp(x, 10, 10);
  expect((await fill(x, ref, 3)).frames).toBe(3);
  expect(x.sync("_AudioConverterReset", ref)).toBe(0);
  serveRamp(x, 10, 10);
  await fill(x, ref, 2);
  expect(getInt16(x, Address.Output, 2)).toEqual([0, 200]);
});

test("FillComplexBuffer writes non-interleaved float output through several buffers", async () => {
  const { x, ref } = converterFor(MONO_16, { rate: 44100, channels: 2, float: true, planar: true });
  serveRamp(x, 4, 4);
  x.view.setUint32(Address.Word, 10, true);
  x.list(
    Address.OutputList,
    [
      { data: Address.Output, size: 64 },
      { data: Address.Output + 0x100, size: 64 },
    ],
    1,
  );
  expect(
    await x.call(
      "_AudioConverterFillComplexBuffer",
      ref,
      GUEST_PROC,
      USER_DATA,
      Address.Word,
      Address.OutputList,
      0,
    ),
  ).toBe(0);
  expect(x.word(Address.Word)).toBe(4);
  expect(x.view.getFloat32(Address.Output + 4, true)).toBeCloseTo(100 / 32768, 7);
  expect(x.view.getFloat32(Address.Output + 0x100 + 4, true)).toBeCloseTo(100 / 32768, 7);
});
