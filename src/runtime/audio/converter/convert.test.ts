import { expect, test } from "vite-plus/test";
import { ConverterStatus } from "./format";
import { Address } from "./testing/fixture";
import { MONO_16, WORD, converterFor, getInt16, putInt16 } from "./testing/helpers";

test("ConvertBuffer converts 16-bit integer to float and back", () => {
  const toFloat = converterFor(MONO_16, { ...MONO_16, float: true });
  const x = toFloat.x;
  putInt16(x, Address.Input, [16384, -16384, 0]);
  x.view.setUint32(Address.Size, 12, true);
  expect(
    x.sync(
      "_AudioConverterConvertBuffer",
      toFloat.ref,
      6,
      Address.Input,
      Address.Size,
      Address.Output,
    ),
  ).toBe(0);
  expect(x.word(Address.Size)).toBe(12);
  expect([0, 4, 8].map((at) => x.view.getFloat32(Address.Output + at, true))).toEqual([
    0.5, -0.5, 0,
  ]);
  const back = x.create({ ...MONO_16, float: true }, MONO_16);
  x.view.setUint32(Address.Size, 6, true);
  expect(
    x.sync("_AudioConverterConvertBuffer", back, 12, Address.Output, Address.Size, Address.Input),
  ).toBe(0);
  expect(getInt16(x, Address.Input, 3)).toEqual([16384, -16384, 0]);
});

test("ConvertBuffer duplicates mono into stereo and averages stereo into mono", () => {
  const up = converterFor(MONO_16, { ...MONO_16, channels: 2 }),
    { x } = up;
  putInt16(x, Address.Input, [1000, -2000]);
  x.view.setUint32(Address.Size, 8, true);
  x.sync("_AudioConverterConvertBuffer", up.ref, 4, Address.Input, Address.Size, Address.Output);
  expect(getInt16(x, Address.Output, 4)).toEqual([1000, 1000, -2000, -2000]);
  expect(x.word(Address.Size)).toBe(8);
  const down = x.create({ ...MONO_16, channels: 2 }, MONO_16);
  putInt16(x, Address.Input, [1000, 3000, -2000, -4000]);
  x.view.setUint32(Address.Size, 4, true);
  x.sync("_AudioConverterConvertBuffer", down, 8, Address.Input, Address.Size, Address.Output);
  expect(getInt16(x, Address.Output, 2)).toEqual([2000, -3000]);
});

test("ConvertBuffer rejects a rate change, bad sizes and planar stereo", () => {
  const { x, ref } = converterFor(MONO_16, { ...MONO_16, rate: 22050 });
  x.view.setUint32(Address.Size, 100, true);
  expect(
    x.sync("_AudioConverterConvertBuffer", ref, 4, Address.Input, Address.Size, Address.Output),
  ).toBe(ConverterStatus.OperationNotSupported);
  const same = x.create(MONO_16, { ...MONO_16, float: true });
  expect(
    x.sync("_AudioConverterConvertBuffer", same, 3, Address.Input, Address.Size, Address.Output),
  ).toBe(ConverterStatus.InvalidInputSize);
  x.view.setUint32(Address.Size, 7, true);
  expect(
    x.sync("_AudioConverterConvertBuffer", same, 4, Address.Input, Address.Size, Address.Output),
  ).toBe(ConverterStatus.InvalidOutputSize);
  const planar = x.create({ ...MONO_16, channels: 2 }, { ...MONO_16, channels: 2, planar: true });
  expect(
    x.sync("_AudioConverterConvertBuffer", planar, 4, Address.Input, Address.Size, Address.Output),
  ).toBe(ConverterStatus.OperationNotSupported);
});

test("ConvertComplexBuffer moves between interleaved and non-interleaved stereo", () => {
  const stereo = { rate: 44100, channels: 2 } as const;
  const split = converterFor(stereo, { ...stereo, planar: true }),
    { x } = split;
  putInt16(x, Address.Input, [1, 2, 3, 4, 5, 6]);
  x.list(Address.InputList, [{ data: Address.Input, size: 12 }], 2);
  x.list(
    Address.OutputList,
    [
      { data: Address.Output, size: 6 },
      { data: Address.Output + 0x100, size: 6 },
    ],
    1,
  );
  expect(
    x.sync(
      "_AudioConverterConvertComplexBuffer",
      split.ref,
      3,
      Address.InputList,
      Address.OutputList,
    ),
  ).toBe(0);
  expect(getInt16(x, Address.Output, 3)).toEqual([1, 3, 5]);
  expect(getInt16(x, Address.Output + 0x100, 3)).toEqual([2, 4, 6]);
  const join = x.create({ ...stereo, planar: true }, stereo);
  x.list(
    Address.InputList,
    [
      { data: Address.Output, size: 6 },
      { data: Address.Output + 0x100, size: 6 },
    ],
    1,
  );
  x.list(Address.OutputList, [{ data: Address.Input + 0x100, size: 12 }], 2);
  expect(
    x.sync("_AudioConverterConvertComplexBuffer", join, 3, Address.InputList, Address.OutputList),
  ).toBe(0);
  expect(getInt16(x, Address.Input + 0x100, 6)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(x.word(Address.OutputList + WORD + WORD)).toBe(12);
  expect(
    x.sync("_AudioConverterConvertComplexBuffer", join, 4, Address.InputList, Address.OutputList),
  ).toBe(ConverterStatus.InvalidInputSize);
});
