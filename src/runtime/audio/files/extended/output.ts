import { read32, type GuestMemory } from "../../../memory/guest-memory";
import { StreamResampler } from "../../stream-output";
import { bytesView, LINEAR_PCM, streamDescription, tag } from "../audio-file-format";
import type { StreamFormat } from "../audio-file-format";
import { BufferList, clientFormat, ExtendedStatus } from "../client-format";
import type { ClientFormat, ExtendedOutput } from "../client-format";
import { AudioFileError, AudioFileStatus } from "../types";
import type { FileWriter } from "../types";
import { encodeFileSamples } from "./file-samples";

const BITS_PER_BYTE = 8;
/** kAudioConverterErr_FormatNotSupported: no encoder for the file's format. */
const NO_ENCODER = tag("fmt?");

/** Converts the client's linear PCM and appends it to an audio file. */
export class FrameOutput implements ExtendedOutput {
  readonly #client: { format: ClientFormat | undefined; resampler: StreamResampler | undefined };
  /** Writes happen in the order of the calls, also when guest threads overlap them. */
  #pending: Promise<void> = Promise.resolve();
  #frames: number;

  constructor(
    private readonly cpu: GuestMemory,
    private readonly writer: FileWriter,
    private readonly format: StreamFormat,
    frames: number,
  ) {
    this.#frames = frames;
    this.#client = {
      format: format.format === LINEAR_PCM ? clientFormat(streamDescription(format)) : undefined,
      resampler: undefined,
    };
  }
  get frames(): number {
    return this.#frames;
  }

  setClient(client: ClientFormat): number {
    if (this.format.format !== LINEAR_PCM) return NO_ENCODER;
    const { rate, channels } = client.format;
    this.#client.format = client;
    this.#client.resampler =
      rate === this.format.rate ? undefined : new StreamResampler(rate, this.format.rate, channels);
    return 0;
  }

  /** Reads the client's buffers at once, and is done when the file has them. */
  async write(frames: number, list: number): Promise<void> {
    const { format, resampler } = this.#client;
    if (!format)
      throw new AudioFileError(
        this.format.format === LINEAR_PCM
          ? ExtendedStatus.InvalidDataFormat
          : ExtendedStatus.NonPCMClientFormat,
      );
    const samples = this.#samples(format, frames, list),
      bytes = encodeFileSamples(this.format, resampler ? resampler.process(samples) : samples);
    const append = async () => {
      if (!bytes.length) return;
      await this.writer.writePackets(this.#frames, bytes, []);
      this.#frames += bytes.length / this.format.frameBytes;
    };
    const done = this.#pending.then(append);
    this.#pending = done.catch(() => undefined);
    await done;
  }
  async finish(): Promise<void> {
    await this.#pending;
    await this.writer.flush();
  }

  #samples({ format, codec, planar }: ClientFormat, frames: number, list: number): Float32Array[] {
    const { channels, frameBytes, bits } = format,
      buffers = planar ? channels : 1,
      length = frames * frameBytes;
    const input = Array.from({ length: buffers }, (_, index) => {
      const entry = list + BufferList.First + index * BufferList.Stride,
        data = read32(this.cpu, entry + BufferList.Data);
      if (
        index >= read32(this.cpu, list) ||
        !data ||
        read32(this.cpu, entry + BufferList.ByteSize) < length
      )
        throw new AudioFileError(AudioFileStatus.Parameter);
      return bytesView(this.cpu.read(data, length));
    });
    return Array.from({ length: channels }, (_, channel) => {
      const view = input[planar ? channel : 0],
        start = planar ? 0 : (channel * bits) / BITS_PER_BYTE;
      return Float32Array.from({ length: frames }, (__, frame) =>
        view ? codec.get(view, start + frame * frameBytes) : 0,
      );
    });
  }
}
