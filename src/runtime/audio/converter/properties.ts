import { tag } from "../files/audio-file-format";
import { u32 } from "../files/audio-file-format";
import type { Converter } from "./converter";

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
} as const;
const SETTABLE: readonly number[] = [
  PropertyId.SampleRateConverterComplexity,
  PropertyId.SampleRateConverterQuality,
];
export const WORD_BYTES = 4;

export function propertyWritable(id: number): boolean {
  return SETTABLE.includes(id);
}

/** The bytes one buffer must hold to carry `frames` frames of the layout. */
function bytesFor(frames: number, frameBytes: number): number {
  return Math.ceil(frames) * frameBytes;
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
    ratio = output.rate / input.rate;
  switch (id) {
    case PropertyId.CurrentInputStreamDescription:
      return input.description;
    case PropertyId.CurrentOutputStreamDescription:
      return output.description;
    case PropertyId.MinimumInputBufferSize:
    case PropertyId.MaximumInputPacketSize:
      return u32(input.frameBytes);
    case PropertyId.MinimumOutputBufferSize:
    case PropertyId.MaximumOutputPacketSize:
      return u32(output.frameBytes);
    case PropertyId.CalculateInputBufferSize:
      return u32(bytesFor(Math.floor(requested / output.frameBytes) / ratio, input.frameBytes));
    case PropertyId.CalculateOutputBufferSize:
      return u32(bytesFor(Math.floor(requested / input.frameBytes) * ratio, output.frameBytes));
    case PropertyId.SampleRateConverterQuality:
      return u32(converter.quality);
    case PropertyId.SampleRateConverterComplexity:
      return u32(converter.complexity);
    default:
      return undefined;
  }
}

/** Stores a writable word property; the caller has checked the id and size. */
export function setProperty(converter: Converter, id: number, data: Uint8Array): void {
  const value = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true);
  if (id === PropertyId.SampleRateConverterQuality) converter.quality = value;
  else converter.complexity = value;
}
