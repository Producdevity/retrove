import type { AacConfig } from "../../codecs/aac-config";
import { AAC, HE_AAC } from "../../codecs/mpeg-decoder";
import { f64, formatList, tag, u32 } from "../audio-file-format";
import type { StreamFormat } from "../audio-file-format";
import { fileProperties } from "../audio-file-packets";
import type { FrameCounts, PacketLayout, ReadBytes } from "../audio-file-packets";
import type { AudioFileRecord } from "../types";

const FRAMES = 1024;
const SHORT_FRAMES = 960;
const REPLICATED = 2;

/** Where the packets of a file are. */
export class PacketPlaces {
  readonly #starts: number[] = [];
  readonly #offsets: number[] = [0];
  #contiguous = true;
  #ordered = true;
  max = 0;

  add(start: number, bytes: number): void {
    const { dataAt, dataSize } = this;
    if (this.count && start !== dataAt + dataSize) this.#contiguous = false;
    if (this.count && start < this.end) this.#ordered = false;
    this.#starts.push(start);
    this.#offsets.push(dataSize + bytes);
    this.max = Math.max(this.max, bytes);
  }
  get count(): number {
    return this.#starts.length;
  }
  /** Whether no packet starts before the end of an earlier one, as a stream needs. */
  get ordered(): boolean {
    return this.#ordered;
  }
  get dataAt(): number {
    return this.#starts[0] ?? 0;
  }
  /** Bytes of the packets alone. */
  get dataSize(): number {
    return this.#offsets.at(-1) ?? 0;
  }
  /** The end of the last packet in the file. */
  get end(): number {
    const last = this.count - 1;
    return (this.#starts[last] ?? 0) + this.dataSize - (this.#offsets[last] ?? 0);
  }
  table(): Pick<PacketLayout, "offsets" | "starts"> {
    const offsets = Float64Array.from(this.#offsets);
    return this.#contiguous ? { offsets } : { offsets, starts: Float64Array.from(this.#starts) };
  }
}

/** What an AAC stream can be decoded to, best first; the last is the AAC-LC layer. */
export function aacFormats(config: AacConfig): readonly [StreamFormat, ...StreamFormat[]] {
  const { rate, channels, replicatedRate, short } = config,
    packetFrames = short ? SHORT_FRAMES : FRAMES;
  const base = { flags: 0, packetBytes: 0, frameBytes: 0, channels, bits: 0 },
    core = { ...base, format: AAC, rate, packetFrames };
  if (replicatedRate === undefined) return [core];
  const high = {
    ...base,
    format: HE_AAC,
    rate: replicatedRate,
    packetFrames: packetFrames * REPLICATED,
  };
  return [high, core];
}

export interface PacketFile {
  readonly type: string;
  /** Best first; the last is the file's data format. */
  readonly formats: readonly [StreamFormat, ...StreamFormat[]];
  readonly places: PacketPlaces;
  readonly counts?: FrameCounts | undefined;
  readonly cookie?: Uint8Array | undefined;
  readonly bitRate?: number | undefined;
  /** The largest packet the format allows, where the file's own largest is not the limit. */
  readonly packetLimit?: number;
  /** Seconds that the file lasts, if not just its valid frames count. */
  readonly duration?: number;
  /** The sound data, when the file has more of it than the packets. */
  readonly data?: { readonly at: number; readonly size: number };
}

export function packetRecord(file: PacketFile, read: ReadBytes): AudioFileRecord {
  const { type, formats, places, counts, cookie, bitRate, packetLimit, duration } = file,
    { count, max } = places,
    format = formats.at(-1) ?? formats[0],
    data = file.data ?? { at: places.dataAt, size: places.dataSize };
  const props = fileProperties(type, format, data.size, data.at, { count, max }, counts, cookie);
  props.set(tag("flst"), formatList(formats));
  if (packetLimit) props.set(tag("pkub"), u32(Math.max(packetLimit, max)));
  if (duration) props.set(tag("edur"), f64(duration));
  if (bitRate) props.set(tag("brat"), u32(bitRate));
  return {
    props,
    dataAt: data.at,
    dataSize: data.size,
    count,
    packetBytes: 0,
    ...places.table(),
    read,
  };
}
