import { f64, formatList, streamDescription, tag, u32, u64 } from "../audio-file-format";
import { tableInfo } from "../audio-file-packets";
import { translationBytes } from "../packet-translation";
import type { Packetizer } from "./packetizer";
import type { StreamInfo } from "./stream-header";

/** kAudioFileStreamProperty_* in the order the parser announces them. */
const ORDER = [
  "ffmt",
  "dfmt",
  "flst",
  "mgic",
  "pnfo",
  "bcnt",
  "pcnt",
  "psze",
  "pkub",
  "abpp",
  "brat",
  "doff",
  "redy",
] as const;
export const ANNOUNCED = ORDER.map(tag);
export const READY = tag("redy");
/** Properties that exist but never have a value here: channel layout and info dictionary. */
const VALUELESS: readonly number[] = [tag("cmap"), tag("info")];
const BITS_PER_BYTE = 8;

export const isStreamProperty = (id: number): boolean =>
  ANNOUNCED.includes(id) || VALUELESS.includes(id) || translationBytes(id) !== undefined;
function bitRate(info: StreamInfo, average: number): number {
  const { format } = info;
  if (info.bitRate) return info.bitRate;
  return format.packetFrames
    ? Math.round((average * BITS_PER_BYTE * format.rate) / format.packetFrames)
    : 0;
}

/** The value of a property as guest bytes, or undefined when the stream does not tell it. */
export function streamProperty(
  info: StreamInfo,
  packets: Packetizer,
  id: number,
): Uint8Array | undefined {
  const { format, dataSize, packetCount } = info,
    average = packets.averageBytes;
  const values: Record<(typeof ORDER)[number], () => Uint8Array | undefined> = {
    redy: () => u32(1),
    ffmt: () => u32(info.type),
    dfmt: () => streamDescription(format),
    flst: () => formatList(info.formats ?? [format]),
    mgic: () => info.cookie,
    pnfo: () => info.table && tableInfo(info.table),
    bcnt: () => (dataSize === undefined ? undefined : u64(BigInt(dataSize))),
    pcnt: () => (packetCount === undefined ? undefined : u64(BigInt(packetCount))),
    psze: () => (packets.largestBytes ? u32(packets.largestBytes) : undefined),
    pkub: () => (packets.largestBytes ? u32(packets.largestBytes) : undefined),
    abpp: () => (average ? f64(average) : undefined),
    brat: () => {
      const rate = bitRate(info, average);
      return rate ? u32(rate) : undefined;
    },
    doff: () => u64(BigInt(info.dataAt)),
  };
  const name = ORDER.find((entry) => tag(entry) === id);
  return name && values[name]();
}
