import type { Size } from "../formats/image-geometry";
import type { Attachments } from "../objects/attachments";
import type { MediaHost } from "../objects/media-host";
import { MediaObjects } from "../objects/media-objects";
import type { PixelFormat } from "./pixel-formats";
import type { Edges, PlaneLayout } from "./pixel-layout";

/** CVReturn. */
export const VideoStatus = {
  Ok: 0,
  Error: -6660,
  InvalidArgument: -6661,
  AllocationFailed: -6662,
  Unsupported: -6663,
  InvalidPixelFormat: -6680,
  InvalidSize: -6681,
  InvalidAttributes: -6682,
  WouldExceedThreshold: -6689,
} as const;
/** CVPixelBufferLockFlags. */
const LockFlag = { ReadOnly: 1 } as const;

/** A plane with the guest address of its pixel 0,0. */
export interface Plane extends Omit<PlaneLayout, "offset"> {
  readonly address: number;
}
/** What a pixel buffer is made of; `planes` always holds at least one. */
export interface PixelBuffer extends Size {
  readonly format: PixelFormat;
  /** What CVPixelBufferGetBaseAddress returns. */
  readonly base: number;
  readonly planar: boolean;
  readonly planes: readonly Plane[];
  readonly dataSize: number;
  readonly edges: Edges;
  /** Gives the memory back when the buffer is gone. */
  readonly free: () => Promise<void>;
}
interface State extends PixelBuffer {
  readOnlyLocks: number;
  writeLocks: number;
  revision: number;
}

/** CVPixelBuffer: images in guest memory, with the attachments every CVBuffer can carry. */
export class PixelBuffers {
  private readonly objects: MediaObjects<State>;
  constructor(host: MediaHost, attachments: Attachments) {
    this.objects = new MediaObjects<State>(host, "CVPixelBuffer", {
      dispose: async (state, pointer) => {
        await attachments.clear(pointer);
        await state.free();
      },
      describe: ({ width, height, planes }) =>
        `CVPixelBuffer width=${width} height=${height} planes=${planes.length}`,
    });
  }
  create(buffer: PixelBuffer): number {
    return this.objects.create({ ...buffer, readOnlyLocks: 0, writeLocks: 0, revision: 0 });
  }
  get(pointer: number): PixelBuffer | undefined {
    return this.objects.get(pointer);
  }
  lock(pointer: number, flags: number): number {
    const state = this.objects.get(pointer);
    if (!state) return VideoStatus.InvalidArgument;
    if (flags & LockFlag.ReadOnly) state.readOnlyLocks++;
    else state.writeLocks++;
    return VideoStatus.Ok;
  }
  unlock(pointer: number, flags: number): number {
    const state = this.objects.get(pointer);
    if (!state) return VideoStatus.InvalidArgument;
    if (flags & LockFlag.ReadOnly) {
      if (!state.readOnlyLocks) return VideoStatus.Error;
      state.readOnlyLocks--;
      return VideoStatus.Ok;
    }
    if (!state.writeLocks) return VideoStatus.Error;
    state.writeLocks--;
    state.revision++;
    return VideoStatus.Ok;
  }
}
