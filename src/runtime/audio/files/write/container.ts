import { bytesView, LINEAR_PCM, tag } from "../audio-file-format";
import type { StreamFormat } from "../audio-file-format";
import type { Container } from "../audio-file-inspect";
import { AudioFileError } from "../types";
import pcmBits from "./pcm-bits.json";

export interface FileChunk {
  readonly name: number;
  readonly data: Uint8Array;
}

const Flag = { Float: 1, BigEndian: 2, Signed: 4, Packed: 8 } as const;
const CafFlag = { Float: 1, LittleEndian: 2 } as const;
const BITS_PER_BYTE = 8;
const FLOAT_BITS = 32;
const PCM_BITS: readonly number[] = pcmBits.integer;
const FLOAT_PCM_BITS: readonly number[] = pcmBits.float;
const IFF_ALIGNMENT = 2;
const WAVE_PCM = 1;
const WAVE_FLOAT = 3;
const WAVE_MAX_CHANNELS = 0xffff;
const IFF_LIMIT = 0xffffffff;
const EXPONENT_BIAS = 16383;
const MANTISSA_BITS = 63;
const BINARY = 2;
/** The one AIFF-C format version, which its FVER chunk holds. */
const AIFC_VERSION = 0xa2805140;
const AIFF_NONE = "NONE";
const TOO_LARGE = tag("off?");
const UNSUPPORTED_FORMAT = tag("fmt?");
const IMA4 = tag("ima4");

/** Appends big- or little-endian fields to a growing byte list. */
class Writer {
  readonly #parts: number[] = [];
  constructor(readonly little = false) {}
  #add(bytes: number, set: (view: DataView) => void): this {
    const part = new Uint8Array(bytes);
    set(bytesView(part));
    this.#parts.push(...part);
    return this;
  }
  code = (value: number): this =>
    this.#add(Uint32Array.BYTES_PER_ELEMENT, (v) => v.setUint32(0, value));
  text = (value: string): this => this.code(tag(value));
  short = (value: number): this =>
    this.#add(Uint16Array.BYTES_PER_ELEMENT, (v) => v.setUint16(0, value, this.little));
  word = (value: number): this =>
    this.#add(Uint32Array.BYTES_PER_ELEMENT, (v) => v.setUint32(0, value, this.little));
  wide = (value: bigint): this =>
    this.#add(BigInt64Array.BYTES_PER_ELEMENT, (v) => v.setBigInt64(0, value));
  double = (value: number): this =>
    this.#add(Float64Array.BYTES_PER_ELEMENT, (v) => v.setFloat64(0, value));
  bytes(value: Uint8Array): this {
    for (const byte of value) this.#parts.push(byte);
    return this;
  }
  done = (): Uint8Array => Uint8Array.from(this.#parts);
}

const isPcm = (format: StreamFormat): boolean =>
  format.format === LINEAR_PCM &&
  !!(format.flags & Flag.Packed) &&
  format.packetFrames === 1 &&
  format.frameBytes === (format.bits / BITS_PER_BYTE) * format.channels &&
  format.packetBytes === format.frameBytes &&
  (format.flags & Flag.Float ? FLOAT_PCM_BITS : PCM_BITS).includes(format.bits);

/** AIFF-C's name for the compression of `format`, or undefined when it has none. */
function compression(format: StreamFormat): string | undefined {
  if (format.format === IMA4) return "ima4";
  if (!isPcm(format)) return undefined;
  const big = !!(format.flags & Flag.BigEndian);
  if (format.flags & Flag.Float) return big && format.bits === FLOAT_BITS ? "fl32" : undefined;
  if (!(format.flags & Flag.Signed)) return undefined;
  if (big || format.bits === BITS_PER_BYTE) return AIFF_NONE;
  return format.bits === BITS_PER_BYTE + BITS_PER_BYTE ? "sowt" : undefined;
}

/** Throws unless a file of this type can hold sound data of this format. */
export function checkFormat(container: Container, format: StreamFormat): void {
  const { flags, bits, channels, rate } = format;
  let valid = rate > 0 && channels > 0 && channels <= WAVE_MAX_CHANNELS;
  if (container === "caff") valid &&= format.format !== LINEAR_PCM || isPcm(format);
  else if (container === "WAVE")
    valid &&=
      isPcm(format) &&
      (bits === BITS_PER_BYTE || !(flags & Flag.BigEndian)) &&
      !!(flags & Flag.Float || !(flags & Flag.Signed) === (bits === BITS_PER_BYTE));
  else {
    const name = compression(format);
    valid &&= container === "AIFC" ? name !== undefined : name === AIFF_NONE;
  }
  if (!valid) throw new AudioFileError(UNSUPPORTED_FORMAT);
}

function extended(writer: Writer, value: number): Writer {
  const exponent = Math.floor(Math.log2(value));
  return writer
    .short(exponent + EXPONENT_BIAS)
    .wide(
      BigInt.asIntN(
        BigInt64Array.BYTES_PER_ELEMENT * BITS_PER_BYTE,
        BigInt(value * BINARY ** (MANTISSA_BITS - exponent)),
      ),
    );
}

function iffChunk(writer: Writer, name: number, data: Uint8Array): void {
  writer.code(name).word(data.length).bytes(data);
  if (data.length % IFF_ALIGNMENT) writer.bytes(Uint8Array.of(0));
}

function commonChunk(format: StreamFormat, packets: number, compressed: boolean): Uint8Array {
  const common = new Writer()
    .short(format.channels)
    .word(packets)
    .short(format.bits || BITS_PER_BYTE + BITS_PER_BYTE);
  extended(common, format.rate);
  // AIFF-C names the compression with a code and a Pascal string, here an empty one.
  if (compressed) common.text(compression(format) ?? AIFF_NONE).short(0);
  return common.done();
}

function waveChunk({ flags, channels, rate, frameBytes, bits }: StreamFormat): Uint8Array {
  return new Writer(true)
    .short(flags & Flag.Float ? WAVE_FLOAT : WAVE_PCM)
    .short(channels)
    .word(rate)
    .word(rate * frameBytes)
    .short(frameBytes)
    .short(bits)
    .done();
}

function cafDescription(format: StreamFormat): Uint8Array {
  const { flags } = format,
    linear = format.format === LINEAR_PCM;
  const cafFlags = linear
    ? (flags & Flag.Float ? CafFlag.Float : 0) | (flags & Flag.BigEndian ? 0 : CafFlag.LittleEndian)
    : flags;
  return new Writer()
    .double(format.rate)
    .code(format.format)
    .word(cafFlags)
    .word(format.packetBytes)
    .word(format.packetFrames)
    .word(format.channels)
    .word(format.bits)
    .done();
}

export interface FileShape {
  readonly container: Container;
  readonly format: StreamFormat;
  readonly before: readonly FileChunk[];
  readonly dataSize: number;
  readonly packets: number;
  /** Bytes after the sound data, with its padding. */
  readonly trailing: number;
}

/** Everything in front of the sound data, with sizes for the data and the whole file. */
export function fileHeader(shape: FileShape): Uint8Array {
  const { container, format, before, dataSize, packets, trailing } = shape;
  if (container === "caff") {
    const caf = new Writer().text("caff").short(1).short(0);
    for (const { name, data } of [{ name: tag("desc"), data: cafDescription(format) }, ...before])
      caf.code(name).wide(BigInt(data.length)).bytes(data);
    return caf
      .text("data")
      .wide(BigInt(dataSize + Uint32Array.BYTES_PER_ELEMENT))
      .word(0)
      .done();
  }
  const wave = container === "WAVE",
    body = new Writer(wave);
  if (container === "AIFC") iffChunk(body, tag("FVER"), new Writer().word(AIFC_VERSION).done());
  if (wave) iffChunk(body, tag("fmt "), waveChunk(format));
  else iffChunk(body, tag("COMM"), commonChunk(format, packets, container === "AIFC"));
  for (const { name, data } of before) iffChunk(body, name, data);
  if (wave) body.text("data").word(dataSize);
  else
    body
      .text("SSND")
      .word(dataSize + BigInt64Array.BYTES_PER_ELEMENT)
      .word(0)
      .word(0);
  const inside = body.done(),
    size = Uint32Array.BYTES_PER_ELEMENT + inside.length + dataSize + trailing;
  if (size > IFF_LIMIT) throw new AudioFileError(TOO_LARGE);
  return new Writer(wave)
    .text(wave ? "RIFF" : "FORM")
    .word(size)
    .text(container)
    .bytes(inside)
    .done();
}

/** The padding of the sound data and the chunks after it. */
export function fileTrailer(
  container: Container,
  after: readonly FileChunk[],
  dataSize: number,
): Uint8Array {
  const writer = new Writer(container === "WAVE");
  if (container !== "caff" && dataSize % IFF_ALIGNMENT) writer.bytes(Uint8Array.of(0));
  for (const { name, data } of after)
    if (container === "caff") writer.code(name).wide(BigInt(data.length)).bytes(data);
    else iffChunk(writer, name, data);
  return writer.done();
}
