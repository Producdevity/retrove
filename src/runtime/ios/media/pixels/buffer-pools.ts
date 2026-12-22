import { classPointer } from "../../foundation/core-foundation/types";
import { CoreVideoSymbols } from "../core-video-symbols";
import type { Size } from "../formats/image-geometry";
import type { MediaHost } from "../objects/media-host";
import { MediaObjects } from "../objects/media-objects";
import type { BufferAttributes } from "./buffer-attributes";
import { allocateBuffer } from "./create-buffers";
import { VideoStatus } from "./pixel-buffers";
import type { PixelBuffer, PixelBuffers } from "./pixel-buffers";
import type { PixelFormat } from "./pixel-formats";

const MILLISECONDS = 1000;

/** What a pool was created with; the dictionaries are the pool's own copies or zero. */
export interface PoolSettings {
  readonly format: PixelFormat;
  readonly size: Size;
  readonly attributes: BufferAttributes;
  readonly minimumCount: number;
  /** Seconds after which an unused buffer may go, zero for never. */
  readonly maximumAge: number;
  readonly poolDictionary: number;
  readonly bufferDictionary: number;
}
interface Idle {
  readonly buffer: PixelBuffer;
  readonly since: number;
}
interface Pool extends PoolSettings {
  /** Unused buffers, the longest unused first. */
  idle: Idle[];
  inUse: number;
  closed: boolean;
  /** Whether a request failed at the threshold since a buffer last became free. */
  refused: boolean;
}

/** CVPixelBufferPool: buffers of one kind whose memory is used again after their release. */
export class BufferPools {
  private readonly objects: MediaObjects<Pool>;
  constructor(
    private readonly host: MediaHost,
    private readonly buffers: PixelBuffers,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.objects = new MediaObjects<Pool>(host, "CVPixelBufferPool", {
      dispose: async (pool) => {
        pool.closed = true;
        await this.trim(pool, () => true);
        if (pool.poolDictionary) await host.release(pool.poolDictionary);
        if (pool.bufferDictionary) await host.release(pool.bufferDictionary);
      },
      describe: ({ size, inUse, idle }) =>
        `CVPixelBufferPool width=${size.width} height=${size.height} buffers=${inUse + idle.length}`,
    });
  }
  create(settings: PoolSettings): number {
    return this.objects.create({ ...settings, idle: [], inUse: 0, closed: false, refused: false });
  }
  get(pointer: number): PoolSettings | undefined {
    return this.objects.get(pointer);
  }
  /** A buffer for the caller, or the reason there is none. */
  async take(pointer: number, threshold = Infinity): Promise<{ buffer: number } | number> {
    const pool = this.objects.get(pointer);
    if (!pool) return VideoStatus.InvalidArgument;
    const recycled = pool.idle.pop()?.buffer;
    if (!recycled && pool.inUse >= threshold) {
      pool.refused = true;
      return VideoStatus.WouldExceedThreshold;
    }
    const buffer =
      recycled ?? (await allocateBuffer(this.host, pool.format, pool.size, pool.attributes));
    if (buffer === "too large") return VideoStatus.InvalidSize;
    if (!buffer) return VideoStatus.AllocationFailed;
    pool.inUse++;
    await this.ageOut(pool);
    return {
      buffer: this.buffers.create({ ...buffer, free: () => this.giveBack(pointer, pool, buffer) }),
    };
  }
  async flush(pointer: number, everything: boolean): Promise<void> {
    const pool = this.objects.get(pointer);
    if (!pool) return;
    if (everything) await this.trim(pool, () => true);
    else await this.ageOut(pool);
  }
  private async giveBack(pointer: number, pool: Pool, buffer: PixelBuffer): Promise<void> {
    pool.inUse--;
    if (pool.closed) {
      await buffer.free();
      return;
    }
    pool.idle.push({ buffer, since: this.now() });
    if (!pool.refused) return;
    pool.refused = false;
    const { host } = this,
      center = await host.send(classPointer(host, "NSNotificationCenter"), "defaultCenter"),
      name = host.autorelease(
        host.makeString(CoreVideoSymbols._kCVPixelBufferPoolFreeBufferNotification),
      );
    await host.send(Number(center), "postNotificationName:object:", [name, pointer]);
  }
  private async ageOut(pool: Pool): Promise<void> {
    const { maximumAge, minimumCount } = pool;
    if (!maximumAge) return;
    const oldest = this.now() - maximumAge * MILLISECONDS;
    let spare = pool.inUse + pool.idle.length - minimumCount;
    await this.trim(pool, ({ since }) => since <= oldest && spare-- > 0);
  }
  private async trim(pool: Pool, goes: (idle: Idle) => boolean): Promise<void> {
    const [gone, kept]: [Idle[], Idle[]] = [[], []];
    for (const entry of pool.idle) (goes(entry) ? gone : kept).push(entry);
    pool.idle = kept;
    for (const { buffer } of gone) await buffer.free();
  }
}
