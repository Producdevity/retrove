import { ImageStateWord } from "../../../graphics/gles/image-textures";
import { WORD_BYTES } from "../../abi/scalars";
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
  NotOpenGlCompatible: -6683,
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
  /** The guest block that the buffer's textures watch, once there is one. */
  image: number;
  /** Brings what GL drew into those textures back to memory. */
  readBack: (() => Promise<void>) | undefined;
}

/** CVPixelBuffer: images in guest memory, with the attachments every CVBuffer can carry. */
export class PixelBuffers {
  private readonly objects: MediaObjects<State>;
  constructor(
    private readonly host: MediaHost,
    attachments: Attachments,
  ) {
    this.objects = new MediaObjects<State>(host, "CVPixelBuffer", {
      dispose: async (state, pointer) => {
        await attachments.clear(pointer);
        if (state.image) host.heap.free(state.image);
        await state.free();
      },
      describe: ({ width, height, planes }) =>
        `CVPixelBuffer width=${width} height=${height} planes=${planes.length}`,
    });
  }
  create(buffer: PixelBuffer): number {
    return this.objects.create({
      ...buffer,
      readOnlyLocks: 0,
      writeLocks: 0,
      image: 0,
      readBack: undefined,
    });
  }
  get(pointer: number): PixelBuffer | undefined {
    return this.objects.get(pointer);
  }
  /** The block that tells the buffer's textures about changes. */
  share(pointer: number, readBack: () => Promise<void>): number {
    const state = this.objects.get(pointer);
    if (!state) return 0;
    state.readBack = readBack;
    state.image ||= this.host.zero(ImageStateWord.Count * WORD_BYTES);
    this.publish(state, "Writers", state.writeLocks);
    return state.image;
  }
  /** Whether GL can have drawn into one of the buffer's textures. */
  rendered(pointer: number): boolean {
    const image = this.objects.get(pointer)?.image;
    return Boolean(image && this.host.read(image + ImageStateWord.Rendered * WORD_BYTES));
  }
  lock(pointer: number, flags: number): number | Promise<number> {
    const state = this.objects.get(pointer);
    if (!state) return VideoStatus.InvalidArgument;
    const locked = (): number => {
      if (flags & LockFlag.ReadOnly) state.readOnlyLocks++;
      else this.publish(state, "Writers", ++state.writeLocks);
      return VideoStatus.Ok;
    };
    return state.readBack && this.rendered(pointer) ? state.readBack().then(locked) : locked();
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
    this.publish(state, "Writers", --state.writeLocks);
    if (state.image) {
      const revision = this.host.read(state.image + ImageStateWord.Revision * WORD_BYTES);
      this.publish(state, "Revision", revision + 1);
    }
    return VideoStatus.Ok;
  }
  private publish({ image }: State, word: keyof typeof ImageStateWord, value: number): void {
    if (image) this.host.write(image + ImageStateWord[word] * WORD_BYTES, value);
  }
}
