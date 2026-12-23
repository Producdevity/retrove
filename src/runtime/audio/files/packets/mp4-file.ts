import { parseAacConfig } from "../../codecs/aac-config";
import { fourText } from "../audio-file-format";
import type { ReadBytes } from "../audio-file-packets";
import { AudioFileError, AudioFileStatus, type AudioFileRecord } from "../types";
import { boxAt, BoxFields, boxesIn, movieBox } from "./mp4-boxes";
import { trackCounts, type Clock } from "./mp4-gapless";
import { samplePlaces, sampleTicks } from "./mp4-samples";
import { aacFormats, packetRecord, type PacketFile } from "./packet-record";

const VERSION_BYTES = 4;
const HANDLER_TYPE_AT = 8;
const TIMESCALE = { short: 12, wide: 20 } as const;
const BRAND_AT = 8;
/** kAudioFileM4AType and kAudioFileMPEG4Type. */
const FileType = { Audio: "m4af", Movie: "mp4f" } as const;
const AUDIO_BRANDS: readonly string[] = ["M4A ", "M4B "];
/** The sample description: a count, then entries that are boxes. */
const DESCRIPTIONS_AT = 8;
const Entry = { Version: 8, Bytes: 28 } as const;
/** What QuickTime's versions of the audio description add to it. */
const Extension = { None: 0, First: 16, Second: 36 } as const;
const EXTENSIONS: readonly number[] = Object.values(Extension);

function clock(header: Uint8Array | undefined): Clock {
  const fields = new BoxFields(header),
    scale = fields.word(fields.version === 1 ? TIMESCALE.wide : TIMESCALE.short);
  if (!scale) throw new AudioFileError(AudioFileStatus.Invalid);
  return { scale };
}

/** The elementary stream descriptor of the track's only AAC description. */
function streamDescriptor(descriptions: Uint8Array): Uint8Array | undefined {
  const entries = boxesIn(descriptions.subarray(DESCRIPTIONS_AT)),
    entry = entries[0];
  if (entries.length !== 1 || entry?.name !== "mp4a") return undefined;
  const version = new BoxFields(entry.body).half(Entry.Version),
    boxes = entry.body.subarray(Entry.Bytes + (EXTENSIONS[version] ?? 0));
  return (boxAt(boxes, "esds") ?? boxAt(boxes, "wave", "esds"))?.subarray(VERSION_BYTES);
}

/** The packets of one track box of a movie, or undefined if it is no AAC this can read. */
export function aacTrack(
  movie: Uint8Array,
  track: Uint8Array,
  size: number,
): Omit<PacketFile, "type"> | undefined {
  const handler = boxAt(track, "mdia", "hdlr"),
    tables = boxAt(track, "mdia", "minf", "stbl"),
    descriptions = tables && boxAt(tables, "stsd"),
    cookie = descriptions && streamDescriptor(descriptions),
    config = cookie && parseAacConfig(cookie);
  if (!handler || fourText(handler, HANDLER_TYPE_AT) !== "soun" || !config) return undefined;
  const formats = aacFormats(config),
    core = formats.at(-1) ?? formats[0],
    places = samplePlaces(tables, size);
  if (!places.count) return { formats, places, cookie };
  const counts = trackCounts(movie, track, {
    movie: clock(boxAt(movie, "mvhd")),
    media: clock(boxAt(track, "mdia", "mdhd")),
    rate: core.rate,
    total: places.count * core.packetFrames,
    ticks: sampleTicks(tables),
  });
  return { formats, places, counts, cookie };
}

/** The first AAC track of an MPEG-4 file, or undefined if it has none this can read. */
export async function mp4Track(
  read: ReadBytes,
  size: number,
  head: Uint8Array,
): Promise<PacketFile | undefined> {
  const movie = await movieBox(read, size);
  for (const { name, body } of boxesIn(movie)) {
    const track = name === "trak" ? aacTrack(movie, body, size) : undefined;
    if (!track) continue;
    if (!track.places.count) return undefined;
    const type = AUDIO_BRANDS.includes(fourText(head, BRAND_AT)) ? FileType.Audio : FileType.Movie;
    return { type, ...track };
  }
  return undefined;
}

export async function mp4File(
  read: ReadBytes,
  size: number,
  head: Uint8Array,
): Promise<AudioFileRecord | undefined> {
  const track = await mp4Track(read, size, head);
  return track && packetRecord(track, read);
}
