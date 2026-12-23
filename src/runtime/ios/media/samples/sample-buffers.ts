import type { Callback } from "../pixels/create-buffers";
import type { Attachments } from "../objects/attachments";
import { CoreMediaSymbols } from "../core-media-symbols";
import { newDictionary, post } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { MediaObjects } from "../objects/media-objects";
import type { Time } from "../time/rational";
import type { TimedSamples } from "./sample-timing";

/** The errors of the CMSampleBuffer functions. */
export const SampleStatus = {
  Ok: 0,
  AllocationFailed: -12730,
  RequiredParameterMissing: -12731,
  AlreadyHasDataBuffer: -12732,
  BufferNotReady: -12733,
  SampleIndexOutOfRange: -12734,
  BufferHasNoSampleSizes: -12735,
  BufferHasNoSampleTimingInfo: -12736,
  ArrayTooSmall: -12737,
  InvalidEntryCount: -12738,
  CannotSubdivide: -12739,
  InvalidMediaTypeForOperation: -12741,
  InvalidSampleData: -12742,
  InvalidMediaFormat: -12743,
  Invalidated: -12744,
} as const;

/** What a sample buffer is created from; it retains the objects. */
export interface Samples extends TimedSamples {
  /** A CMBlockBuffer or zero. */
  readonly data: number;
  /** A CVImageBuffer or zero. */
  readonly image: number;
  readonly format: number;
  /** Nothing, one size for all samples, or one each. */
  readonly sizes: readonly number[];
  /** AudioStreamPacketDescriptions that came with the samples. */
  readonly packets?: Uint8Array | undefined;
  readonly ready: boolean;
  readonly makeReady: Callback;
}
interface InvalidateCallback {
  readonly target: number;
  /** The low and the high word of the 64-bit reference value. */
  readonly context: readonly [number, number];
}
interface State extends Samples {
  data: number;
  ready: boolean;
  valid: boolean;
  /** The sample buffer whose readiness this one shares, or zero. */
  tracked: number;
  invalidate: InvalidateCallback | undefined;
  outputTime: Time | undefined;
  /** The array of one mutable dictionary for each sample, or zero. */
  sampleAttachments: number;
  /** Packet descriptions in guest memory, once someone asked for a pointer to them. */
  packetAddress: number;
}
export type SampleBuffer = Omit<State, "data" | "ready" | "valid" | "tracked"> &
  Readonly<Pick<State, "data" | "ready" | "valid" | "tracked">>;

/** CMSampleBuffer: samples of one media type with their timing, sizes and attachments. */
export class SampleBuffers {
  private readonly objects: MediaObjects<State>;
  constructor(
    private readonly host: MediaHost,
    readonly attachments: Attachments,
  ) {
    this.objects = new MediaObjects<State>(host, "CMSampleBuffer", {
      dispose: async (state, pointer) => {
        await attachments.clear(pointer);
        for (const held of [
          state.data,
          state.image,
          state.format,
          state.tracked,
          state.sampleAttachments,
        ])
          if (held) await host.release(held);
        if (state.packetAddress) host.heap.free(state.packetAddress);
      },
      describe: ({ count, valid, ready }) =>
        `CMSampleBuffer numSamples=${count} valid=${valid} dataReady=${ready}`,
    });
  }
  create(samples: Samples): number {
    for (const held of [samples.data, samples.image, samples.format])
      if (held) this.host.retain(held);
    return this.objects.create({
      ...samples,
      valid: true,
      tracked: 0,
      invalidate: undefined,
      outputTime: undefined,
      sampleAttachments: 0,
      packetAddress: 0,
    });
  }
  /** A sample buffer that has not been invalidated. */
  get(pointer: number): SampleBuffer | undefined {
    const state = this.objects.get(pointer);
    return state?.valid ? state : undefined;
  }
  /** Why `get` finds nothing. */
  absence(pointer: number): number {
    return this.objects.get(pointer)
      ? SampleStatus.Invalidated
      : SampleStatus.RequiredParameterMissing;
  }
  async invalidate(pointer: number): Promise<number> {
    const state = this.objects.get(pointer);
    if (!state?.valid) return this.absence(pointer);
    const { invalidate } = state;
    // The callback runs once, and still finds a valid buffer.
    state.invalidate = undefined;
    if (invalidate) await this.host.callGuest(invalidate.target, [pointer, ...invalidate.context]);
    state.valid = false;
    return SampleStatus.Ok;
  }
  setData(pointer: number, data: number): number {
    const state = this.objects.get(pointer);
    if (!state?.valid) return this.absence(pointer);
    if (state.data || state.image) return SampleStatus.AlreadyHasDataBuffer;
    state.data = this.host.retain(data);
    return SampleStatus.Ok;
  }
  /** Whether the data can be read; buffers without samples only mark a point in the stream. */
  isReady(pointer: number): boolean {
    const state = this.objects.get(pointer);
    if (!state?.valid) return false;
    if (state.tracked) return this.isReady(state.tracked);
    return state.ready || state.count === 0;
  }
  async markReady(pointer: number): Promise<number> {
    const state = this.objects.get(pointer);
    if (!state?.valid) return this.absence(pointer);
    const became = !state.ready;
    state.ready = true;
    if (became)
      await post(this.host, CoreMediaSymbols._kCMSampleBufferNotification_DataBecameReady, pointer);
    return state.tracked ? this.markReady(state.tracked) : SampleStatus.Ok;
  }
  async makeReady(pointer: number): Promise<number> {
    const state = this.objects.get(pointer);
    if (!state?.valid) return this.absence(pointer);
    if (this.isReady(pointer)) return SampleStatus.Ok;
    if (state.tracked) return this.makeReady(state.tracked);
    const { target, context } = state.makeReady;
    if (!target || (await this.host.callGuest(target, [pointer, context])))
      return SampleStatus.BufferNotReady;
    return this.markReady(pointer);
  }
  async track(pointer: number, other: number): Promise<number> {
    const state = this.objects.get(pointer);
    if (!state?.valid) return this.absence(pointer);
    if (!this.objects.get(other) || this.follows(other, pointer))
      return SampleStatus.RequiredParameterMissing;
    const previous = state.tracked;
    state.tracked = this.host.retain(other);
    if (previous) await this.host.release(previous);
    return SampleStatus.Ok;
  }
  /** The dictionaries of the samples, created on request. */
  async sampleAttachments(pointer: number, create: boolean): Promise<number> {
    const state = this.get(pointer);
    if (!state) return 0;
    if (!state.sampleAttachments && create && state.count) {
      const dictionaries: number[] = [];
      for (let index = 0; index < state.count; index++)
        dictionaries.push(await newDictionary(this.host));
      state.sampleAttachments = this.host.array(dictionaries);
      for (const dictionary of dictionaries) await this.host.release(dictionary);
    }
    return state.sampleAttachments;
  }
  /** Gives `target` copies of what is attached to the source and to its samples from `start`. */
  async copyAttachments(source: number, target: number, start: number): Promise<void> {
    await this.attachments.propagate(source, target);
    const from = await this.sampleAttachments(source, false);
    if (!from) return;
    const originals = this.host.items(from).slice(start),
      copies = this.host.items(await this.sampleAttachments(target, true));
    for (const [index, copy] of copies.entries())
      await this.host.send(copy, "addEntriesFromDictionary:", [originals[index] ?? 0]);
  }
  private follows(pointer: number, other: number): boolean {
    if (pointer === other) return true;
    const tracked = this.objects.get(pointer)?.tracked;
    return tracked ? this.follows(tracked, other) : false;
  }
}
