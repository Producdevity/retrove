import type { QueueFormat } from "../../../audio/queue/audio-queue-format";
import {
  bytesView,
  LINEAR_PCM,
  readDescription,
  tag,
} from "../../../audio/files/audio-file-format";
import type { StreamFormat } from "../../../audio/files/audio-file-format";
import { inspectAudioFile } from "../../../audio/files/audio-file-inspect";
import { aacTrack } from "../../../audio/files/packets/mp4-file";
import { packetRecord } from "../../../audio/files/packets/packet-record";
import type { PacketFile } from "../../../audio/files/packets/packet-record";
import { samplePlaces } from "../../../audio/files/packets/mp4-samples";
import { boxAt } from "../../../audio/files/packets/mp4-boxes";
import { sampleReader } from "../../../audio/files/sample-reader";
import type { SampleReader } from "../../../audio/files/sample-reader";
import type { AudioFileRecord } from "../../../audio/files/types";
import { MP3 } from "../../../audio/codecs/mpeg-decoder";
import { blobReader } from "../container/blob-reader";
import type { Movie, MovieTrack } from "../container/movie";
import { editedParts } from "../timeline/edits";
import { ticks } from "../timeline/timeline";
import type { Part } from "../timeline/timeline";
import { pcmFormat, pcmReader } from "./pcm-track";

const MPEG4_FILE = "mp4f";
/** Offsets in a sound sample description, after its box header. */
const Entry = { Channels: 16, Rate: 24 } as const;
const FIXED_ONE = 0x10000;
const MP3_CODE = ".mp3";
const MP3_FRAMES = 1152;
/** The sound of the frames before the first one, which MPEG decoders need a few of. */
const UNTRIMMED = { priming: 0, remainder: 0 } as const;

/** The packets of a compressed track or file, for output that is not decoded. */
export interface SoundPackets {
  readonly record: AudioFileRecord;
  readonly format: StreamFormat;
  readonly cookie: Uint8Array | undefined;
}
/** The sound of one track; every reader has a decoder of its own. */
export interface SoundMedia {
  readonly rate: number;
  readonly channels: number;
  readonly frames: number;
  /** Absent for uncompressed sound. */
  readonly packets: SoundPackets | undefined;
  /** The format in the file. */
  readonly format: StreamFormat;
  open(): Promise<SampleReader | undefined>;
}

function packetsOf(record: AudioFileRecord): SoundPackets | undefined {
  const description = record.props.get(tag("dfmt"));
  const format = description && readDescription(description);
  if (!format || format.format === LINEAR_PCM) return undefined;
  return { record, format, cookie: record.props.get(tag("mgic")) };
}
const streamFormat = ({ id, ...format }: QueueFormat): StreamFormat => ({ format: id, ...format });
async function recordMedia(record: AudioFileRecord): Promise<SoundMedia | undefined> {
  const reader = await sampleReader(record);
  if (!reader) return undefined;
  const { format, frames } = reader,
    described = record.props.get(tag("dfmt"));
  reader.close();
  return {
    rate: format.rate,
    channels: format.channels,
    frames,
    packets: packetsOf(record),
    format: described ? readDescription(described) : streamFormat(format),
    open: () => sampleReader(record),
  };
}

function mp3Packets(track: MovieTrack, size: number): Omit<PacketFile, "type"> | undefined {
  const { name, body } = track.description,
    tables = boxAt(track.box, "mdia", "minf", "stbl");
  if (name !== MP3_CODE || !tables) return undefined;
  const view = bytesView(body);
  return {
    formats: [
      {
        format: MP3,
        rate: view.getUint32(Entry.Rate) / FIXED_ONE,
        flags: 0,
        packetBytes: 0,
        packetFrames: MP3_FRAMES,
        frameBytes: 0,
        channels: view.getUint16(Entry.Channels),
        bits: 0,
      },
    ],
    places: samplePlaces(tables, size),
  };
}
const fromStart = (media: SoundMedia, start = ticks(0, media.rate)): Part<SoundMedia> => {
  const duration = ticks(media.frames, media.rate);
  return { media, from: { start: ticks(0, media.rate), duration }, to: { start, duration } };
};

/** The sound of a movie track after its edit list; nothing for a codec this runtime lacks. */
export async function movieSound(
  movie: Movie,
  track: MovieTrack,
  size: number,
): Promise<Part<SoundMedia>[]> {
  const uncompressed = pcmFormat(track);
  if (uncompressed) {
    const open = async () => pcmReader(track, uncompressed, movie.read),
      reader = await open();
    if (!reader) return [];
    const { rate, channels } = uncompressed,
      media = {
        rate,
        channels,
        frames: reader.frames,
        packets: undefined,
        format: streamFormat(uncompressed),
        open,
      };
    return editedParts(movie, track, Math.round((reader.frames * track.timescale) / rate), media);
  }
  const packets = aacTrack(movie.box, track.box, size) ?? mp3Packets(track, size);
  if (!packets?.places.count) return [];
  const [delay] = track.edits,
    shown = track.edits.filter(({ start }) => start !== undefined);
  const core = packets.formats.at(-1) ?? packets.formats[0],
    total = packets.places.count * core.packetFrames;
  if (shown.length <= 1 && (delay?.start !== undefined || !delay)) {
    // One cut only trims what surrounds the sound, which the reader of audio files does as well.
    const media = await recordMedia(packetRecord({ type: MPEG4_FILE, ...packets }, movie.read));
    return media ? [fromStart(media)] : [];
  }
  const counts = { valid: BigInt(total), ...UNTRIMMED },
    media = await recordMedia(packetRecord({ type: MPEG4_FILE, ...packets, counts }, movie.read));
  return media
    ? editedParts(movie, track, Math.round((total * track.timescale) / core.rate), media)
    : [];
}

/** The sound of a file that holds nothing else, such as an MP3, WAVE or Core Audio file. */
export async function fileSound(file: Blob): Promise<Part<SoundMedia>[]> {
  const record = await inspectAudioFile(blobReader(file), file.size).catch(() => undefined),
    media = record && (await recordMedia(record));
  return media ? [fromStart(media)] : [];
}
