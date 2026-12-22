import type { Attachments } from "../objects/attachments";
import type { MediaHost } from "../objects/media-host";
import { MediaObjects } from "../objects/media-objects";

/** Results of the CMBlockBuffer functions. */
export const BlockStatus = {
  Ok: 0,
  StructureAllocationFailed: -12700,
  BlockAllocationFailed: -12701,
  BadCustomBlockSource: -12702,
  BadOffset: -12703,
  BadLength: -12704,
  BadPointer: -12705,
  Empty: -12706,
  Unallocated: -12707,
} as const;
export const BlockFlag = {
  AssureMemoryNow: 1,
  AlwaysCopyData: 2,
  PermitEmptyReference: 8,
} as const;
/** The words of CMBlockBufferCustomBlockSource. */
export interface BlockSource {
  readonly allocate: number;
  readonly free: number;
  readonly context: number;
}
/** Memory that a buffer owns, or will ask for when it is first needed. */
export interface Block {
  address: number;
  readonly length: number;
  readonly allocator: number;
  readonly source: BlockSource | undefined;
}
interface Part {
  readonly offset: number;
  readonly length: number;
}
interface MemoryPart extends Part {
  readonly block: Block;
}
interface ReferencePart extends Part {
  readonly buffer: number;
}
type Segment = MemoryPart | ReferencePart;
/** Bytes of one block that lie next to each other. */
export interface Span {
  readonly block: Block;
  readonly offset: number;
  readonly length: number;
}

const lengthOf = (segments: readonly Segment[]): number =>
  segments.reduce((total, { length }) => total + length, 0);

/** CMBlockBuffer: one range of offsets over blocks of memory and parts of other block buffers. */
export class BlockBuffers {
  private readonly objects: MediaObjects<Segment[]>;
  constructor(
    private readonly host: MediaHost,
    attachments: Attachments,
  ) {
    this.objects = new MediaObjects<Segment[]>(host, "CMBlockBuffer", {
      dispose: async (segments, pointer) => {
        await attachments.clear(pointer);
        for (const segment of segments)
          await ("buffer" in segment ? host.release(segment.buffer) : this.free(segment.block));
      },
      describe: (segments) =>
        `CMBlockBuffer totalDataLength: ${lengthOf(segments)} segments: ${segments.length}`,
    });
  }
  create(): number {
    return this.objects.create([]);
  }
  exists(buffer: number): boolean {
    return this.objects.get(buffer) !== undefined;
  }
  isEmpty(buffer: number): boolean {
    return this.objects.get(buffer)?.length === 0;
  }
  length(buffer: number): number {
    return lengthOf(this.objects.get(buffer) ?? []);
  }
  append(buffer: number, segment: Segment): void {
    this.objects.get(buffer)?.push(segment);
    if ("buffer" in segment) this.host.retain(segment.buffer);
  }
  /** Checks a range as the access functions do; its bytes may still lack memory. */
  check(buffer: number, offset: number, length: number): number {
    if (!this.exists(buffer)) return BlockStatus.BadPointer;
    if (this.isEmpty(buffer)) return BlockStatus.Empty;
    const total = this.length(buffer);
    if (offset >= total) return BlockStatus.BadOffset;
    return length > total - offset ? BlockStatus.BadLength : BlockStatus.Ok;
  }
  /** The memory behind a range in order; shorter than the range where a reference is not filled. */
  spans(buffer: number, offset: number, length: number): Span[] {
    const result: Span[] = [];
    let skipped = offset,
      wanted = length;
    for (const segment of this.objects.get(buffer) ?? []) {
      if (!wanted) break;
      if (skipped >= segment.length) {
        skipped -= segment.length;
        continue;
      }
      const count = Math.min(wanted, segment.length - skipped),
        start = segment.offset + skipped;
      if ("buffer" in segment) result.push(...this.spans(segment.buffer, start, count));
      else result.push({ block: segment.block, offset: start, length: count });
      skipped = 0;
      wanted -= count;
    }
    return result;
  }
  /** Allocates every block that a range, or the whole buffer, still waits for. */
  async assure(buffer: number): Promise<number> {
    if (!this.exists(buffer)) return BlockStatus.BadPointer;
    if (this.isEmpty(buffer)) return BlockStatus.Empty;
    for (const { block } of this.spans(buffer, 0, this.length(buffer))) {
      const status = await this.allocate(block);
      if (status !== BlockStatus.Ok) return status;
    }
    return BlockStatus.Ok;
  }
  async allocate(block: Block): Promise<number> {
    if (block.address) return BlockStatus.Ok;
    const { host } = this,
      { source, allocator, length } = block;
    if (source && !source.allocate) return BlockStatus.BadCustomBlockSource;
    block.address = await (source
      ? host.callGuest(source.allocate, [source.context, length])
      : host.allocate(allocator, length));
    return block.address ? BlockStatus.Ok : BlockStatus.BlockAllocationFailed;
  }
  /** Copies a range out; undefined when part of it has no memory. */
  read(buffer: number, offset: number, length: number): Uint8Array | undefined {
    const bytes = new Uint8Array(length);
    let filled = 0;
    for (const span of this.spans(buffer, offset, length)) {
      if (!span.block.address) return undefined;
      bytes.set(this.host.cpu.read(span.block.address + span.offset, span.length), filled);
      filled += span.length;
    }
    return filled === length ? bytes : undefined;
  }
  write(buffer: number, offset: number, bytes: Uint8Array): void {
    let used = 0;
    for (const span of this.spans(buffer, offset, bytes.length)) {
      this.host.cpu.write(
        span.block.address + span.offset,
        bytes.subarray(used, used + span.length),
      );
      used += span.length;
    }
  }
  /** A buffer the caller owns over new memory that holds these bytes, zero without memory. */
  async copyOf(bytes: Uint8Array, allocator: number): Promise<number> {
    const block: Block = { address: 0, length: bytes.length, allocator, source: undefined };
    if ((await this.allocate(block)) !== BlockStatus.Ok) return 0;
    this.host.cpu.write(block.address, bytes);
    const buffer = this.create();
    this.append(buffer, { block, offset: 0, length: bytes.length });
    return buffer;
  }
  private async free({ address, length, source, allocator }: Block): Promise<void> {
    if (!address) return;
    if (!source) await this.host.deallocate(allocator, address);
    else if (source.free) await this.host.callGuest(source.free, [source.context, address, length]);
  }
}
