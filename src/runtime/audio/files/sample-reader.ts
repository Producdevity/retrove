import { MP3, MPEG_FORMATS, openPacketDecoder } from "../codecs/mpeg-decoder";
import type { PacketDecoder } from "../codecs/mpeg-decoder";
import { IMA4_PACKET_FRAMES, IMA4Decoder } from "../codecs/ima4";
import { decodeSamples, imaFormat, pcmCodec, queueFormat } from "../queue/audio-queue-format";
import type { QueueFormat } from "../queue/audio-queue-format";
import { ASBD_BYTES, bytesView, tag } from "./audio-file-format";
import { PacketWindow } from "./packets/packet-window";
import { AudioFileError, AudioFileStatus, type AudioFileRecord } from "./types";

const PRIMING_AT = 8;
/** What Core Audio takes AAC to start with where nothing says so (Apple's TN2258). */
export const AAC_PRIMING = 2112;

/** An audio file's samples by frame, decoded on demand. */
export interface SampleReader {
  readonly format: QueueFormat;
  readonly frames: number;
  /** Interleaved samples from `start`, which with `count` must lie inside the file. */
  read(start: number, count: number): Promise<Float32Array>;
  close(): void;
}

function invalid(): never {
  throw new AudioFileError(AudioFileStatus.Invalid);
}
/** The best format the file decodes to, and how many of its frames make one of the data format. */
function fileFormat(file: AudioFileRecord): { format: QueueFormat; scale: number } {
  const best = file.props.get(tag("flst")),
    description = file.props.get(tag("dfmt"));
  if (!description) return invalid();
  const plain = queueFormat(description);
  if (!best || !MPEG_FORMATS.includes(plain.id)) return { format: plain, scale: 1 };
  const format = queueFormat(best.subarray(0, ASBD_BYTES));
  return { format, scale: format.rate / plain.rate };
}
/** The file's playable frames and the priming frames before them. */
function frameRange(file: AudioFileRecord, { format, scale }: ReturnType<typeof fileFormat>) {
  const packets = file.props.get(tag("pnfo")),
    total = file.count * format.packetFrames;
  if (!packets) {
    const priming = MPEG_FORMATS.includes(format.id) && format.id !== MP3 ? AAC_PRIMING * scale : 0;
    return { frames: Math.max(0, total - priming), priming };
  }
  const view = bytesView(packets),
    priming = view.getInt32(PRIMING_AT, true) * scale;
  return {
    frames: Math.max(0, Math.min(Number(view.getBigInt64(0, true)) * scale, total - priming)),
    priming,
  };
}

/** IMA4 packets, each of which builds on the one before it. */
function imaDecoder(channels: number): PacketDecoder {
  let decoder = new IMA4Decoder(channels);
  return {
    channels,
    packetFrames: IMA4_PACKET_FRAMES,
    decode: (packet) => decoder.decode(packet) ?? invalid(),
    configure: () => true,
    reset: () => {
      decoder = new IMA4Decoder(channels);
    },
    close: () => {},
  };
}

/** A reader for `file`, or undefined when its packets need a codec this runtime lacks. */
export async function sampleReader(file: AudioFileRecord): Promise<SampleReader | undefined> {
  const found = fileFormat(file),
    { format } = found,
    { frames, priming } = frameRange(file, found);
  if (pcmCodec(format))
    return {
      format,
      frames,
      read: async (start, count) => {
        const bytes = await file.read(
          file.dataAt + (priming + start) * format.frameBytes,
          count * format.frameBytes,
        );
        return decodeSamples(format, bytes, null) ?? invalid();
      },
      close: () => {},
    };
  const decoder = imaFormat(format)
    ? imaDecoder(format.channels)
    : await openPacketDecoder(format, file.props.get(tag("mgic")));
  if (!decoder) return undefined;
  const window = new PacketWindow(file, decoder, format.id);
  return {
    format,
    frames,
    read: (start, count) => window.read(priming + start, count),
    close: () => decoder.close(),
  };
}
