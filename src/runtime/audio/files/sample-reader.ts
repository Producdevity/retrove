import { IMA4Decoder, IMA4_PACKET_FRAMES } from "../codecs/ima4";
import { decodeSamples, imaFormat, pcmCodec, queueFormat } from "../queue/audio-queue-format";
import type { QueueFormat } from "../queue/audio-queue-format";
import { bytesView, tag } from "./audio-file-format";
import { AudioFileError, AudioFileStatus, type AudioFileRecord } from "./types";

const PRIMING_AT = 8;

/** An audio file's samples by frame, decoded on demand from linear PCM or IMA4 packets. */
export interface SampleReader {
  readonly format: QueueFormat;
  readonly frames: number;
  /** Interleaved samples from `start`, which with `count` must lie inside the file. */
  read(start: number, count: number): Promise<Float32Array>;
}

function invalid(): never {
  throw new AudioFileError(AudioFileStatus.Invalid);
}
function fileFormat(file: AudioFileRecord): QueueFormat {
  const description = file.props.get(tag("dfmt"));
  return description ? queueFormat(description) : invalid();
}
/** The file's playable frames and the priming frames before them. */
function frameRange(file: AudioFileRecord, format: QueueFormat) {
  const packets = file.props.get(tag("pnfo"));
  if (!packets) return { frames: file.count * format.packetFrames, priming: 0 };
  const view = bytesView(packets);
  return { frames: Number(view.getBigInt64(0, true)), priming: view.getInt32(PRIMING_AT, true) };
}

/** Keeps the packets around the last read, because each IMA4 packet builds on the one before. */
class IMA4Window {
  #decoder: IMA4Decoder;
  #samples = new Float32Array();
  #start = 0;
  constructor(
    private readonly file: AudioFileRecord,
    private readonly format: QueueFormat,
  ) {
    this.#decoder = new IMA4Decoder(format.channels);
  }
  async read(start: number, count: number): Promise<Float32Array> {
    const { channels } = this.format;
    const end = this.#start + this.#samples.length / channels;
    if (start < this.#start || start > end) {
      this.#decoder = new IMA4Decoder(channels);
      this.#samples = new Float32Array();
      this.#start = Math.floor(start / IMA4_PACKET_FRAMES) * IMA4_PACKET_FRAMES;
    }
    await this.#extend(start, start + count);
    const at = (start - this.#start) * channels;
    return this.#samples.slice(at, at + count * channels);
  }
  async #extend(start: number, end: number): Promise<void> {
    const { channels } = this.format,
      { packetBytes, dataAt } = this.file;
    const next = this.#start / IMA4_PACKET_FRAMES + this.#packets(),
      last = Math.ceil(end / IMA4_PACKET_FRAMES);
    if (last <= next) return;
    const bytes = await this.file.read(dataAt + next * packetBytes, (last - next) * packetBytes);
    const decoded = this.#decoder.decode(bytes) ?? invalid();
    const dropped = Math.min(
      this.#packets(),
      Math.floor((start - this.#start) / IMA4_PACKET_FRAMES),
    );
    const kept = this.#samples.subarray(dropped * IMA4_PACKET_FRAMES * channels);
    const samples = new Float32Array(kept.length + decoded.length);
    samples.set(kept);
    samples.set(decoded, kept.length);
    this.#samples = samples;
    this.#start += dropped * IMA4_PACKET_FRAMES;
  }
  #packets(): number {
    return this.#samples.length / this.format.channels / IMA4_PACKET_FRAMES;
  }
}

/** A reader for `file`, or undefined when its packets need a codec this runtime lacks. */
export function sampleReader(file: AudioFileRecord): SampleReader | undefined {
  const format = fileFormat(file),
    { frames, priming } = frameRange(file, format);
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
    };
  if (!imaFormat(format)) return undefined;
  const window = new IMA4Window(file, format);
  return { format, frames, read: (start, count) => window.read(priming + start, count) };
}
