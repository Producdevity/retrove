import { WORD_BYTES } from "../../abi/scalars";
import { CoreMediaSymbols } from "../core-media-symbols";
import { TIME_BYTES, timeBytes } from "../core-media-time";
import type { MediaHost } from "../objects/media-host";
import { sampleOffset } from "../samples/copy-functions";
import type { SampleBuffers } from "../samples/sample-buffers";
import type { OutputTimes } from "../samples/output-times";
import { compare } from "../time/arithmetic";
import { timeArgument } from "../time/functions";
import { INVALID } from "../time/rational";
import type { Time } from "../time/rational";

/** The words of CMBufferCallbacks. */
const Word = {
  Version: 0,
  Refcon: 1,
  Decode: 2,
  Presentation: 3,
  Duration: 4,
  IsReady: 5,
  Compare: 6,
  ReadyNotification: 7,
  Size: 8,
} as const;
const WORDS = 9;
/** The first version whose structure ends with getSize. */
const VERSION_WITH_SIZE = 1;
const BYTE = 0xff;

type TimeOf = (buffer: number) => Time | Promise<Time>;
type NumberOf = (buffer: number) => number | Promise<number>;
/** What a queue asks about its buffers; an absent callback leaves the question open. */
export interface BufferCallbacks {
  readonly decode: TimeOf | undefined;
  readonly presentation: TimeOf | undefined;
  readonly duration: TimeOf;
  readonly isReady: NumberOf | undefined;
  /** A CFComparisonResult. */
  readonly compare: ((left: number, right: number) => number | Promise<number>) | undefined;
  readonly size: NumberOf | undefined;
  /** The name of the notification a buffer posts once it is ready, zero for none. */
  readonly readyNotification: number;
}

/** The callbacks an app supplies, or the ones of CMSampleBuffers in the form an app can read. */
export class CallbackTables {
  /** The sample buffer callbacks by the address of the structure an app got. */
  private readonly own = new Map<number, BufferCallbacks>();
  private readonly addresses = new Map<string, number>();
  constructor(
    private readonly host: MediaHost,
    private readonly samples: SampleBuffers,
    private readonly output: OutputTimes,
  ) {}

  /** Reads a structure of callbacks; undefined when it is not usable. */
  read(address: number): BufferCallbacks | undefined {
    const known = this.own.get(address);
    if (known) return known;
    const { host } = this,
      word = (index: number) => host.read(address + index * WORD_BYTES),
      version = word(Word.Version),
      duration = word(Word.Duration);
    if (version > VERSION_WITH_SIZE || !duration) return undefined;
    const refcon = word(Word.Refcon);
    const optional = <T>(index: number, make: (target: number) => T): T | undefined =>
      word(index) ? make(word(index)) : undefined;
    const time =
      (target: number): TimeOf =>
      (buffer) =>
        this.guestTime(target, [buffer, refcon]);
    const number =
      (target: number): NumberOf =>
      (buffer) =>
        host.callGuest(target, [buffer, refcon]);
    return {
      decode: optional(Word.Decode, time),
      presentation: optional(Word.Presentation, time),
      duration: time(duration),
      isReady: optional(
        Word.IsReady,
        (target) => async (buffer) =>
          // A Boolean fills only the low byte of the result.
          (await host.callGuest(target, [buffer, refcon])) & BYTE,
      ),
      compare: optional(
        Word.Compare,
        (target) => async (left: number, right: number) =>
          (await host.callGuest(target, [left, right, refcon])) | 0,
      ),
      size: version >= VERSION_WITH_SIZE ? optional(Word.Size, number) : undefined,
      readyNotification: word(Word.ReadyNotification),
    };
  }
  /** The address of the callbacks for sample buffers, which stays valid. */
  forSamples(sorted: boolean): number {
    const key = sorted ? "sorted" : "unsorted",
      known = this.addresses.get(key);
    if (known) return known;
    const { host } = this,
      callbacks = this.sampleCallbacks(sorted),
      address = host.zero(WORDS * WORD_BYTES);
    const write = (index: number, value: number) => host.write(address + index * WORD_BYTES, value);
    const time = (name: string, read: TimeOf | undefined) =>
      host.hostGate({ name }, async (a) => {
        const [result, buffer] = [a(0), a(1)];
        host.cpu.write(result, timeBytes((await read?.(buffer)) ?? INVALID));
        return result;
      });
    write(Word.Version, VERSION_WITH_SIZE);
    write(Word.Decode, time("CMBufferGetDecodeTimeStamp", callbacks.decode));
    write(Word.Presentation, time("CMBufferGetPresentationTimeStamp", callbacks.presentation));
    write(Word.Duration, time("CMBufferGetDuration", callbacks.duration));
    write(
      Word.IsReady,
      host.hostGate({ name: "CMBufferIsDataReady" }, (a) => callbacks.isReady?.(a(0)) ?? 0),
    );
    if (callbacks.compare)
      write(
        Word.Compare,
        host.hostGate({ name: "CMBufferCompare" }, (a) => callbacks.compare?.(a(0), a(1)) ?? 0),
      );
    write(Word.ReadyNotification, callbacks.readyNotification);
    write(
      Word.Size,
      host.hostGate({ name: "CMBufferGetSize" }, (a) => callbacks.size?.(a(0)) ?? 0),
    );
    this.own.set(address, callbacks);
    this.addresses.set(key, address);
    return address;
  }
  private sampleCallbacks(sorted: boolean): BufferCallbacks {
    const { samples, output, host } = this;
    return {
      decode: output.decode,
      presentation: output.presentation,
      duration: output.duration,
      isReady: (buffer) => Number(samples.isReady(buffer)),
      compare: sorted
        ? async (left, right) =>
            compare(await output.presentation(left), await output.presentation(right))
        : undefined,
      size: (buffer) => {
        const found = samples.get(buffer);
        return found ? sampleOffset(found, found.count) : 0;
      },
      readyNotification: host.makeString(
        CoreMediaSymbols._kCMSampleBufferNotification_DataBecameReady,
      ),
    };
  }
  private async guestTime(target: number, args: readonly number[]): Promise<Time> {
    const { host } = this,
      result = host.zero(TIME_BYTES);
    try {
      await host.callGuest(target, [result, ...args]);
      return timeArgument((index) => host.read(result + index * WORD_BYTES), 0);
    } finally {
      host.heap.free(result);
    }
  }
}
