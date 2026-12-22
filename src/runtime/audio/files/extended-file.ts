import type { GuestMemory } from "../../memory/guest-memory";
import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../../ios/objc/host";
import {
  FORMAT_BYTES,
  formatBytes,
  LINEAR_PCM,
  pcmCodec,
  queueFormat,
  validFormat,
} from "../queue/audio-queue-format";
import type { PcmCodec, QueueFormat } from "../queue/audio-queue-format";
import { inspectAudioFile, tag } from "./audio-file";
import { u32, u64 } from "./audio-file-format";
import { ClientStream } from "./extended-conversion";
import { sampleReader, type SampleReader } from "./sample-reader";
import { audioURLSource, type AudioFileIO } from "./source";
import { AudioFileStatus, audioStatus } from "./types";
import type { AudioFileImport, AudioFileRecord, AudioSource } from "./types";

const ExtendedStatus = {
  InvalidProperty: -66561,
  InvalidPropertySize: -66562,
  NonPCMClientFormat: -66563,
  InvalidDataFormat: -66566,
  InvalidSeek: -66568,
} as const;
const PropertyId = {
  FileFormat: tag("ffmt"),
  ClientFormat: tag("cfmt"),
  FileFrames: tag("#frm"),
  FilePacketBytes: tag("fmps"),
  ClientPacketBytes: tag("cmps"),
} as const;
const Property = { File: 0, Id: 1, Size: 2, Data: 3 } as const;
const PropertyInfo = { Size: 2, Writable: 3 } as const;
const Read = { File: 0, Frames: 1, Buffers: 2 } as const;
const BufferList = { First: 4, Stride: 12, ByteSize: 4, Data: 8 } as const;
const NON_INTERLEAVED = 32;
const BITS_PER_BYTE = 8;
const WORD_BITS = 32;
const WIDE_BITS = 64;
/** Frames converted at a time, so a long read does not hold the whole file. */
const CHUNK_FRAMES = 16384;

interface ClientFormat {
  readonly description: Uint8Array;
  readonly format: QueueFormat;
  readonly codec: PcmCodec;
  readonly planar: boolean;
}
interface ExtendedFile {
  readonly record: AudioFileRecord;
  readonly reader: SampleReader | undefined;
  readonly stream: ClientStream | undefined;
  client: ClientFormat | undefined;
}
interface Buffer {
  readonly entry: number;
  readonly data: number;
  readonly frames: number;
}

function clientFormat(description: Uint8Array): ClientFormat | undefined {
  const format = queueFormat(description),
    planar = (format.flags & NON_INTERLEAVED) !== 0;
  const codec = pcmCodec({
    ...format,
    flags: format.flags & ~NON_INTERLEAVED,
    channels: planar ? 1 : format.channels,
  });
  return codec && validFormat(format) ? { description, format, codec, planar } : undefined;
}

/** The best format the file decodes to, which for HE-AAC is not the format of its AAC-LC layer. */
const fileFormat = ({ reader, record }: ExtendedFile): Uint8Array | undefined =>
  reader ? formatBytes(reader.format) : record.props.get(tag("dfmt"));

function propertyValue(file: ExtendedFile, id: number): Uint8Array | undefined {
  const { props } = file.record;
  switch (id) {
    case PropertyId.FileFormat:
      return fileFormat(file);
    case PropertyId.ClientFormat:
      return file.client?.description ?? fileFormat(file);
    case PropertyId.FileFrames:
      return file.reader && u64(BigInt(file.reader.frames));
    case PropertyId.FilePacketBytes:
      return props.get(tag("psze"));
    case PropertyId.ClientPacketBytes:
      return file.client && u32(file.client.format.frameBytes);
    default:
      return undefined;
  }
}

/** ExtAudioFile reading: sequential frames converted to the client's linear PCM. */
class ExtendedFiles {
  readonly #files = new Map<number, ExtendedFile>();
  #next = 0;
  constructor(
    private readonly cpu: GuestMemory,
    private readonly io: AudioFileIO,
  ) {}

  async open(url: number, output: number): Promise<number> {
    if (!url || !output) return AudioFileStatus.Parameter;
    write32(this.cpu, output, 0);
    let source: AudioSource | undefined;
    try {
      const opened = (source = await audioURLSource(this.io, url));
      const record = await inspectAudioFile(
        (offset, length) => opened.read(offset, length),
        opened.size,
      );
      record.close = () => opened.close?.() ?? Promise.resolve();
      const reader = await sampleReader(record),
        stream = reader && new ClientStream(reader);
      this.#files.set(++this.#next, { record, reader, stream, client: undefined });
      write32(this.cpu, output, this.#next);
      return 0;
    } catch (error) {
      await source?.close?.();
      const status = audioStatus(error);
      if (status !== undefined) return status;
      throw error;
    }
  }
  async dispose(handle: number): Promise<number> {
    const file = this.#files.get(handle);
    if (!file) return AudioFileStatus.Parameter;
    this.#files.delete(handle);
    file.reader?.close();
    await file.record.close?.();
    return 0;
  }
  async close(): Promise<void> {
    for (const handle of [...this.#files.keys()]) await this.dispose(handle);
  }

  propertyInfo(args: GuestArguments): number {
    const file = this.#files.get(args(Property.File));
    if (!file) return AudioFileStatus.Parameter;
    const value = propertyValue(file, args(Property.Id));
    if (!value) return ExtendedStatus.InvalidProperty;
    const size = args(PropertyInfo.Size),
      writable = args(PropertyInfo.Writable);
    if (size) write32(this.cpu, size, value.length);
    if (writable)
      this.cpu.write(
        writable,
        Uint8Array.of(Number(args(Property.Id) === PropertyId.ClientFormat)),
      );
    return 0;
  }
  property(args: GuestArguments): number {
    const file = this.#files.get(args(Property.File)),
      size = args(Property.Size),
      output = args(Property.Data);
    if (!file || !size || !output) return AudioFileStatus.Parameter;
    const value = propertyValue(file, args(Property.Id));
    if (!value) return ExtendedStatus.InvalidProperty;
    if (read32(this.cpu, size) < value.length) return ExtendedStatus.InvalidPropertySize;
    this.cpu.write(output, value);
    write32(this.cpu, size, value.length);
    return 0;
  }
  setProperty(args: GuestArguments): number {
    const file = this.#files.get(args(Property.File)),
      data = args(Property.Data);
    if (!file || !data) return AudioFileStatus.Parameter;
    if (args(Property.Id) !== PropertyId.ClientFormat) return ExtendedStatus.InvalidProperty;
    if (args(Property.Size) !== FORMAT_BYTES) return ExtendedStatus.InvalidPropertySize;
    const description = this.cpu.read(data, FORMAT_BYTES).slice();
    if (queueFormat(description).id !== LINEAR_PCM) return ExtendedStatus.NonPCMClientFormat;
    const client = clientFormat(description);
    if (!client || !file.stream) return ExtendedStatus.InvalidDataFormat;
    file.client = client;
    file.stream.setRate(client.format.rate);
    return 0;
  }

  seek(handle: number, low: number, high: number): number {
    const file = this.#files.get(handle);
    if (!file) return AudioFileStatus.Parameter;
    const frame = Number(
      BigInt.asIntN(WIDE_BITS, BigInt(low >>> 0) | (BigInt(high >>> 0) << BigInt(WORD_BITS))),
    );
    if (frame < 0 || !Number.isSafeInteger(frame)) return ExtendedStatus.InvalidSeek;
    if (!file.stream) return ExtendedStatus.InvalidDataFormat;
    file.stream.seek(frame);
    return 0;
  }
  tell(handle: number, output: number): number {
    const file = this.#files.get(handle);
    if (!file || !output) return AudioFileStatus.Parameter;
    this.cpu.write(output, u64(BigInt(file.stream?.position ?? 0)));
    return 0;
  }

  async read(args: GuestArguments): Promise<number> {
    const file = this.#files.get(args(Read.File)),
      frames = args(Read.Frames),
      list = args(Read.Buffers);
    if (!file || !frames || !list) return AudioFileStatus.Parameter;
    const client = file.client ?? clientFormat(fileFormat(file) ?? new Uint8Array());
    if (!client || !file.stream) return ExtendedStatus.InvalidDataFormat;
    const buffers = this.#buffers(list, client);
    if (!buffers) return AudioFileStatus.Parameter;
    const wanted = Math.min(read32(this.cpu, frames), ...buffers.map((buffer) => buffer.frames));
    write32(this.cpu, frames, 0);
    let done = 0;
    try {
      while (done < wanted) {
        const { channels } = client.format,
          samples = await file.stream.read(Math.min(CHUNK_FRAMES, wanted - done), channels);
        if (!samples.length) break;
        this.#store(client, buffers, samples, done);
        done += samples.length / channels;
      }
    } catch (error) {
      const status = audioStatus(error);
      if (status !== undefined) return status;
      throw error;
    }
    for (const { entry } of buffers)
      write32(this.cpu, entry + BufferList.ByteSize, done * client.format.frameBytes);
    write32(this.cpu, frames, done);
    return 0;
  }
  #buffers(list: number, client: ClientFormat): Buffer[] | undefined {
    const count = client.planar ? client.format.channels : 1;
    if (read32(this.cpu, list) < count) return undefined;
    const buffers = Array.from({ length: count }, (_, index) => {
      const entry = list + BufferList.First + index * BufferList.Stride;
      return {
        entry,
        data: read32(this.cpu, entry + BufferList.Data),
        frames: Math.floor(
          read32(this.cpu, entry + BufferList.ByteSize) / client.format.frameBytes,
        ),
      };
    });
    return buffers.every((buffer) => buffer.data) ? buffers : undefined;
  }
  #store(client: ClientFormat, buffers: readonly Buffer[], samples: Float32Array, at: number) {
    const { frameBytes, bits } = client.format,
      each = samples.length / buffers.length;
    for (const [index, buffer] of buffers.entries()) {
      const bytes = new Uint8Array((each * bits) / BITS_PER_BYTE),
        view = new DataView(bytes.buffer);
      for (let sample = 0; sample < each; sample++)
        client.codec.set(
          view,
          (sample * bits) / BITS_PER_BYTE,
          samples[sample * buffers.length + index] ?? 0,
        );
      this.cpu.write(buffer.data + at * frameBytes, bytes);
    }
  }
}

export function extendedAudioFiles(
  cpu: GuestMemory,
  io: AudioFileIO,
): { funcs: Record<string, AudioFileImport>; close(): Promise<void> } {
  const files = new ExtendedFiles(cpu, io);
  return {
    funcs: {
      _ExtAudioFileOpenURL: (a) => files.open(a(0), a(1)),
      _ExtAudioFileDispose: (a) => files.dispose(a(0)),
      _ExtAudioFileGetPropertyInfo: (a) => files.propertyInfo(a),
      _ExtAudioFileGetProperty: (a) => files.property(a),
      _ExtAudioFileSetProperty: (a) => files.setProperty(a),
      _ExtAudioFileRead: (a) => files.read(a),
      _ExtAudioFileSeek: (a) => files.seek(a(0), a(1), a(Property.Size)),
      _ExtAudioFileTell: (a) => files.tell(a(0), a(1)),
    },
    close: () => files.close(),
  };
}
