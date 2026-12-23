import { BufferList, listBytes, readBufferList } from "../../../audio/converter/buffer-list";
import { ASBD_BYTES, LINEAR_PCM, streamDescription } from "../../../audio/files/audio-file-format";
import type { StreamFormat } from "../../../audio/files/audio-file-format";
import { WORD_BYTES } from "../../abi/scalars";
import type { MediaHost } from "../objects/media-host";
import { store } from "../objects/media-host";
import { MediaObjects } from "../objects/media-objects";
import { rangeBytes } from "../time/functions";
import { INVALID_RANGE } from "../time/ranges";
import type { TimeRange } from "../time/ranges";

const NONINTERLEAVED = 0x20;
const BITS_PER_BYTE = 8;
/** MTAudioProcessingTapFlags. */
export const TapFlag = {
  PreEffects: 1,
  PostEffects: 2,
  StartOfStream: 0x100,
  EndOfStream: 0x200,
} as const;
export const TapStatus = { Ok: 0, InvalidArgument: -12780 } as const;

/** The app's functions; zero for one it did not supply. */
export interface TapCallbacks {
  readonly clientInfo: number;
  readonly init: number;
  readonly finalize: number;
  readonly prepare: number;
  readonly unprepare: number;
  readonly process: number;
}
/** One piece of audio: the bytes of each buffer of an AudioBufferList. */
export interface TapAudio {
  readonly buffers: readonly Uint8Array[];
  readonly frames: number;
  /** TapFlag.StartOfStream and TapFlag.EndOfStream. */
  readonly flags?: number;
  /** Where the audio lies on the track's timeline. */
  readonly range?: TimeRange;
}
/** Supplies audio when the app asks for the source of a tap; a number is an OSStatus error. */
export type TapSource = (frames: number) => TapAudio | number | Promise<TapAudio | number>;

/** Guest memory for the longest piece of audio in the prepared format. */
interface Prepared {
  readonly format: StreamFormat;
  readonly maxFrames: number;
  /** An AudioBufferList, two words of results, then the data of the buffers. */
  readonly address: number;
  readonly buffers: number;
}
interface Tap {
  readonly callbacks: TapCallbacks;
  readonly flags: number;
  storage: number;
  prepared: Prepared | undefined;
  source: TapSource | undefined;
}

/** The words between the buffer list and the data. */
const ResultWord = { Frames: 0, Flags: 1, Count: 2 } as const;
/** Where MTAudioProcessingTapGetSourceAudio puts its results; all but the list may be null. */
export interface SourceResults {
  readonly list: number;
  readonly flags: number;
  readonly range: number;
  readonly frames: number;
}

const bufferCount = ({ flags, channels }: StreamFormat): number =>
  flags & NONINTERLEAVED ? channels : 1;
/** The bytes of one frame in one buffer. */
const frameBytes = ({ frameBytes: given, flags, channels, bits }: StreamFormat): number =>
  given || (bits / BITS_PER_BYTE) * (flags & NONINTERLEAVED ? 1 : channels);

/** The tap's own memory for one buffer. */
const dataOf = ({ address, buffers, maxFrames, format }: Prepared, index: number): number =>
  address +
  listBytes(buffers) +
  ResultWord.Count * WORD_BYTES +
  index * maxFrames * frameBytes(format);

/** MTAudioProcessingTap: an app's function between the decoded audio of a track and its output. */
export class ProcessingTaps {
  private readonly objects: MediaObjects<Tap>;
  constructor(private readonly host: MediaHost) {
    this.objects = new MediaObjects<Tap>(host, "MTAudioProcessingTap", {
      dispose: async ({ callbacks }, pointer) => {
        await this.unprepare(pointer);
        if (callbacks.finalize) await host.callGuest(callbacks.finalize, [pointer]);
      },
      describe: ({ prepared }) => `MTAudioProcessingTap prepared=${prepared !== undefined}`,
    });
  }
  /** A tap that the caller owns, after its init callback has run. */
  async create(callbacks: TapCallbacks, flags: number): Promise<number> {
    const { host } = this,
      state: Tap = { callbacks, flags, storage: 0, prepared: undefined, source: undefined },
      pointer = this.objects.create(state);
    if (!callbacks.init) return pointer;
    const storage = host.zero(WORD_BYTES);
    await host.callGuest(callbacks.init, [pointer, callbacks.clientInfo, storage]);
    state.storage = host.read(storage);
    host.heap.free(storage);
    return pointer;
  }
  exists(pointer: number): boolean {
    return this.objects.get(pointer) !== undefined;
  }
  storage(pointer: number): number {
    return this.objects.get(pointer)?.storage ?? 0;
  }
  /** Whether the tap wants the audio after the volume of the mix is applied. */
  isPostEffects(pointer: number): boolean {
    return Boolean((this.objects.get(pointer)?.flags ?? 0) & TapFlag.PostEffects);
  }
  /** Tells the app the PCM format that `process` passes from now on; false when that cannot be. */
  async prepare(pointer: number, format: StreamFormat, maxFrames: number): Promise<boolean> {
    const { host } = this,
      tap = this.objects.get(pointer);
    if (!tap || format.format !== LINEAR_PCM || maxFrames <= 0) return false;
    await this.unprepare(pointer);
    const buffers = bufferCount(format),
      header = listBytes(buffers) + ResultWord.Count * WORD_BYTES,
      address = host.zero(header + buffers * maxFrames * frameBytes(format));
    tap.prepared = { format, maxFrames, address, buffers };
    if (tap.callbacks.prepare) {
      const description = host.zero(ASBD_BYTES);
      host.cpu.write(description, streamDescription(format));
      await host.callGuest(tap.callbacks.prepare, [pointer, maxFrames, description]);
      host.heap.free(description);
    }
    return true;
  }
  async unprepare(pointer: number): Promise<void> {
    const tap = this.objects.get(pointer),
      prepared = tap?.prepared;
    if (!prepared) return;
    const processing = tap.source !== undefined;
    tap.prepared = undefined;
    if (tap.callbacks.unprepare) await this.host.callGuest(tap.callbacks.unprepare, [pointer]);
    // A process callback of another thread uses the memory until it ends.
    if (!processing) this.host.heap.free(prepared.address);
  }
  /**
   * Runs the app's process callback for up to `frames` frames. The app pulls its input from
   * `source`; the result is what it left in the buffers, or undefined for a tap not prepared.
   */
  async process(
    pointer: number,
    frames: number,
    source: TapSource,
    flags = 0,
  ): Promise<TapAudio | undefined> {
    const { host } = this,
      tap = this.objects.get(pointer),
      prepared = tap?.prepared;
    if (!prepared || tap.source) return undefined;
    const count = Math.min(frames, prepared.maxFrames),
      results = prepared.address + listBytes(prepared.buffers);
    this.layOut(prepared, count);
    host.write(results + ResultWord.Frames * WORD_BYTES, 0);
    host.write(results + ResultWord.Flags * WORD_BYTES, 0);
    tap.source = source;
    try {
      await host.callGuest(tap.callbacks.process, [
        pointer,
        count,
        flags,
        prepared.address,
        results + ResultWord.Frames * WORD_BYTES,
        results + ResultWord.Flags * WORD_BYTES,
      ]);
    } finally {
      tap.source = undefined;
    }
    const made = Math.min(host.read(results + ResultWord.Frames * WORD_BYTES), count),
      entries = readBufferList(host.cpu, prepared.address, prepared.buffers) ?? [],
      audio = {
        frames: entries.length ? made : 0,
        flags: host.read(results + ResultWord.Flags * WORD_BYTES),
        buffers: entries.map(({ data }) =>
          host.cpu.read(data, made * frameBytes(prepared.format)).slice(),
        ),
      };
    if (tap.prepared !== prepared) host.heap.free(prepared.address);
    return audio;
  }
  /** MTAudioProcessingTapGetSourceAudio, which works only while the process callback runs. */
  async sourceAudio(pointer: number, frames: number, out: SourceResults): Promise<number> {
    const { host } = this,
      tap = this.objects.get(pointer);
    if (!tap?.source || !tap.prepared || !out.list || frames < 0) return TapStatus.InvalidArgument;
    const { format, buffers } = tap.prepared,
      size = frameBytes(format);
    if (host.read(out.list + BufferList.Count) < buffers) return TapStatus.InvalidArgument;
    const { prepared } = tap,
      audio = await tap.source(Math.min(frames, prepared.maxFrames));
    if (typeof audio === "number") return audio;
    const given = Math.min(audio.frames, frames, prepared.maxFrames),
      bytes = given * size;
    for (let index = 0; index < buffers; index++) {
      const entry = out.list + BufferList.First + index * BufferList.Stride,
        supplied = host.read(entry + BufferList.Data),
        data = supplied || dataOf(prepared, index);
      if (supplied && host.read(entry + BufferList.ByteSize) < bytes)
        return TapStatus.InvalidArgument;
      host.write(entry + BufferList.Data, data);
      host.cpu.write(data, (audio.buffers[index] ?? new Uint8Array(bytes)).subarray(0, bytes));
      host.write(entry + BufferList.ByteSize, bytes);
    }
    store(host, out.flags, audio.flags ?? 0);
    store(host, out.frames, given);
    if (out.range) host.cpu.write(out.range, rangeBytes(audio.range ?? INVALID_RANGE));
    return TapStatus.Ok;
  }
  /** Points the list at the tap's own memory again, which an app may have replaced. */
  private layOut(prepared: Prepared, frames: number): void {
    const { host } = this,
      { address, buffers, format } = prepared;
    host.write(address + BufferList.Count, buffers);
    for (let index = 0; index < buffers; index++) {
      const entry = address + BufferList.First + index * BufferList.Stride;
      host.write(entry + BufferList.Channels, buffers > 1 ? 1 : format.channels);
      host.write(entry + BufferList.ByteSize, frames * frameBytes(format));
      host.write(entry + BufferList.Data, dataOf(prepared, index));
    }
  }
}
