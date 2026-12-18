import { expect, test } from "vite-plus/test";
import { tag } from "../files/audio-file-format";
import { formatBytes, IMA4 } from "../queue/audio-queue-format";
import { ConverterStatus } from "./format";
import { PropertyId } from "./properties";
import { Address, description, fixture } from "./testing/fixture";
import { MONO_16, WORD, converterFor } from "./testing/helpers";

test("formats the converter cannot handle are rejected with fmt?", () => {
  const x = fixture();
  const create = (source: Uint8Array, destination: Uint8Array) => {
    x.put(Address.Source, source);
    x.put(Address.Destination, destination);
    return x.sync("_AudioConverterNew", Address.Source, Address.Destination, Address.Ref);
  };
  const pcm = description(MONO_16);
  const ima = formatBytes({
    rate: 44100,
    id: IMA4,
    flags: 0,
    packetBytes: 34,
    packetFrames: 64,
    frameBytes: 0,
    channels: 1,
    bits: 0,
  });
  expect(create(ima, pcm)).toBe(ConverterStatus.FormatNotSupported);
  expect(create(pcm, ima)).toBe(ConverterStatus.FormatNotSupported);
  expect(create(description({ rate: 44100, channels: 6 }), pcm)).toBe(
    ConverterStatus.FormatNotSupported,
  );
  expect(x.word(Address.Ref)).toBe(0);
  expect(create(pcm, description({ ...MONO_16, bits: 24 }))).toBe(0);
  expect(ConverterStatus.FormatNotSupported).toBe(tag("fmt?"));
});

test("properties report the stream formats, packet sizes and buffer calculations", () => {
  const { x, ref } = converterFor(MONO_16, { rate: 22050, channels: 2, float: true });
  const get = (id: number, size = WORD, data = Address.Output) => {
    x.view.setUint32(Address.Size, size, true);
    return x.sync("_AudioConverterGetProperty", ref, id, Address.Size, data);
  };
  expect(get(PropertyId.CurrentInputStreamDescription, 40)).toBe(0);
  expect(x.memory.slice(Address.Output, Address.Output + 40)).toEqual(description(MONO_16));
  expect(get(PropertyId.CurrentOutputStreamDescription, 40)).toBe(0);
  expect(x.view.getFloat64(Address.Output, true)).toBe(22050);
  expect(get(PropertyId.CurrentOutputStreamDescription, 39)).toBe(ConverterStatus.BadPropertySize);
  expect(get(PropertyId.MaximumOutputPacketSize)).toBe(0);
  expect(x.word(Address.Output)).toBe(8);
  expect(get(PropertyId.MinimumInputBufferSize)).toBe(0);
  expect(x.word(Address.Output)).toBe(2);
  expect(get(PropertyId.MinimumOutputBufferSize)).toBe(0);
  expect(x.word(Address.Output)).toBe(8);
  x.view.setUint32(Address.Output, 800, true);
  expect(get(PropertyId.CalculateInputBufferSize)).toBe(0);
  expect(x.word(Address.Output)).toBe(400);
  x.view.setUint32(Address.Output, 200, true);
  expect(get(PropertyId.CalculateOutputBufferSize)).toBe(0);
  expect(x.word(Address.Output)).toBe(400);
  expect(get(tag("zzzz"))).toBe(ConverterStatus.PropertyNotSupported);
});

test("sample-rate quality is stored and read-only properties cannot be set", () => {
  const { x, ref } = converterFor(MONO_16, { ...MONO_16, rate: 22050 });
  expect(
    x.sync(
      "_AudioConverterGetPropertyInfo",
      ref,
      PropertyId.SampleRateConverterQuality,
      Address.Size,
      Address.Word,
    ),
  ).toBe(0);
  expect([x.word(Address.Size), x.memory[Address.Word]]).toEqual([4, 1]);
  x.sync(
    "_AudioConverterGetPropertyInfo",
    ref,
    PropertyId.CurrentInputStreamDescription,
    Address.Size,
    Address.Word,
  );
  expect([x.word(Address.Size), x.memory[Address.Word]]).toEqual([40, 0]);
  x.view.setUint32(Address.Input, 0x7f, true);
  expect(
    x.sync(
      "_AudioConverterSetProperty",
      ref,
      PropertyId.SampleRateConverterQuality,
      4,
      Address.Input,
    ),
  ).toBe(0);
  x.view.setUint32(Address.Size, 4, true);
  x.sync(
    "_AudioConverterGetProperty",
    ref,
    PropertyId.SampleRateConverterQuality,
    Address.Size,
    Address.Output,
  );
  expect(x.word(Address.Output)).toBe(0x7f);
  expect(
    x.sync(
      "_AudioConverterSetProperty",
      ref,
      PropertyId.SampleRateConverterQuality,
      3,
      Address.Input,
    ),
  ).toBe(ConverterStatus.BadPropertySize);
  expect(
    x.sync("_AudioConverterSetProperty", ref, PropertyId.MaximumOutputPacketSize, 4, Address.Input),
  ).toBe(ConverterStatus.PropertyNotSupported);
  expect(x.sync("_AudioConverterSetProperty", ref, tag("zzzz"), 4, Address.Input)).toBe(
    ConverterStatus.PropertyNotSupported,
  );
});

test("NewSpecific behaves like New and Dispose invalidates the reference", () => {
  const x = fixture();
  x.put(Address.Source, description(MONO_16));
  x.put(Address.Destination, description({ ...MONO_16, bits: 32 }));
  expect(
    x.sync(
      "_AudioConverterNewSpecific",
      Address.Source,
      Address.Destination,
      1,
      Address.Input,
      Address.Ref,
    ),
  ).toBe(0);
  const ref = x.word(Address.Ref);
  expect(ref).not.toBe(0);
  expect(x.sync("_AudioConverterDispose", ref)).toBe(0);
  expect(x.sync("_AudioConverterDispose", ref)).toBe(ConverterStatus.Param);
  expect(x.sync("_AudioConverterReset", ref)).toBe(ConverterStatus.Param);
  expect(
    x.sync(
      "_AudioConverterSetProperty",
      ref,
      PropertyId.SampleRateConverterQuality,
      4,
      Address.Input,
    ),
  ).toBe(ConverterStatus.Param);
});
