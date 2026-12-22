import { bytesView, tag, u32 } from "../files/audio-file-format";
import type { Converter } from "./converter";
import { ConverterStatus } from "./format";
import { PacketInput } from "./packet-input";

export const PropertyId = {
  MinimumInputBufferSize: tag("mibs"),
  MinimumOutputBufferSize: tag("mobs"),
  MaximumInputPacketSize: tag("xips"),
  MaximumOutputPacketSize: tag("xops"),
  CalculateInputBufferSize: tag("cibs"),
  CalculateOutputBufferSize: tag("cobs"),
  SampleRateConverterComplexity: tag("srca"),
  SampleRateConverterQuality: tag("srcq"),
  CurrentOutputStreamDescription: tag("acod"),
  CurrentInputStreamDescription: tag("acid"),
  PrimeMethod: tag("prmm"),
  PrimeInfo: tag("prim"),
  DecompressionCookie: tag("dmgc"),
} as const;
const SETTABLE: readonly number[] = [
  PropertyId.SampleRateConverterComplexity,
  PropertyId.SampleRateConverterQuality,
];
export const WORD_BYTES = 4;

/** The writable properties of converters that decode packets. */
const PACKET_SETTABLE: readonly number[] = [
  PropertyId.PrimeMethod,
  PropertyId.PrimeInfo,
  PropertyId.DecompressionCookie,
];
const PRIME_INFO_BYTES = 8;
const MAX_PRIME_METHOD = 2;

export function propertyWritable({ input }: Converter, id: number): boolean {
  return SETTABLE.includes(id) || (input instanceof PacketInput && PACKET_SETTABLE.includes(id));
}

/** The bytes one buffer must hold to carry `frames` frames of the layout. */
function bytesFor(frames: number, frameBytes: number): number {
  return Math.ceil(frames) * frameBytes;
}

/** The bytes of input that are enough for `frames` frames, whatever size the packets are. */
function inputBytes(input: Converter["input"], frames: number): number {
  return input instanceof PacketInput
    ? Math.ceil(frames / input.packetFrames) * input.packetBytes
    : bytesFor(frames, input.frameBytes);
}

/**
 * The value of a property, or undefined when it does not exist. `requested` is the word
 * the caller passed in for the two buffer-size calculations.
 */
export function propertyValue(
  converter: Converter,
  id: number,
  requested: number,
): Uint8Array | undefined {
  const { input, output } = converter,
    ratio = output.rate / input.rate,
    packets = input instanceof PacketInput;
  switch (id) {
    case PropertyId.PrimeMethod:
      return packets ? u32(input.primeMethod) : undefined;
    case PropertyId.PrimeInfo:
      return packets ? input.primeInfo : undefined;
    case PropertyId.DecompressionCookie:
      return packets ? input.cookie : undefined;
    case PropertyId.CurrentInputStreamDescription:
      return input.description;
    case PropertyId.CurrentOutputStreamDescription:
      return output.description;
    case PropertyId.MinimumInputBufferSize:
    case PropertyId.MaximumInputPacketSize:
      return u32(packets ? input.packetBytes : input.frameBytes);
    case PropertyId.MinimumOutputBufferSize:
    case PropertyId.MaximumOutputPacketSize:
      return u32(output.frameBytes);
    case PropertyId.CalculateInputBufferSize:
      return u32(inputBytes(input, Math.floor(requested / output.frameBytes) / ratio));
    case PropertyId.CalculateOutputBufferSize:
      if (packets) return undefined;
      return u32(bytesFor(Math.floor(requested / input.frameBytes) * ratio, output.frameBytes));
    case PropertyId.SampleRateConverterQuality:
      return u32(converter.quality);
    case PropertyId.SampleRateConverterComplexity:
      return u32(converter.complexity);
    default:
      return undefined;
  }
}

/** Stores a writable property, and returns a status. */
export function setProperty(converter: Converter, id: number, data: Uint8Array): number {
  const { input } = converter,
    size = id === PropertyId.PrimeInfo ? PRIME_INFO_BYTES : WORD_BYTES;
  if (id === PropertyId.DecompressionCookie && input instanceof PacketInput)
    return input.configure(data) ? 0 : ConverterStatus.FormatNotSupported;
  if (data.length !== size) return ConverterStatus.BadPropertySize;
  const value = bytesView(data).getUint32(0, true);
  switch (id) {
    case PropertyId.SampleRateConverterQuality:
      converter.quality = value;
      return 0;
    case PropertyId.SampleRateConverterComplexity:
      converter.complexity = value;
      return 0;
    default:
      if (!(input instanceof PacketInput)) return ConverterStatus.PropertyNotSupported;
  }
  if (id === PropertyId.PrimeInfo) input.primeInfo = data;
  else if (value > MAX_PRIME_METHOD) return ConverterStatus.Param;
  else input.primeMethod = value;
  return 0;
}
