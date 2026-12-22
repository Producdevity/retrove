import { move, write32 } from "../../memory/guest-memory";
import type { GuestImport } from "../libc/guest-imports";
import { queueAt, type DispatchContext } from "./dispatch-context";
import { blockInPlace, copiedBlock, jobWork } from "./dispatch-jobs";
import { DispatchObject } from "./dispatch-objects";

const EMPTY_DATA = "__dispatch_data_empty";
const FREE_DESTRUCTOR = "__dispatch_data_destructor_free";
const FREE_BLOCK_BYTES = 20;
const POINTER_BYTES = 4;
const BOOLEAN_MASK = 0xff;
const Create = { Buffer: 0, Size: 1, Queue: 2, Destructor: 3 } as const;
const Range = { Data: 0, Offset: 1, Length: 2 } as const;
const Mapping = { Data: 0, Buffer: 1, Size: 2 } as const;
const Region = { Data: 0, Location: 1, Offset: 2 } as const;

/** Part of a buffer, which `owner` keeps alive. */
interface Piece {
  readonly owner: DispatchData;
  readonly address: number;
  readonly size: number;
}

/** Immutable bytes: one buffer of its own, or pieces of the buffers of others. */
export class DispatchData extends DispatchObject {
  readonly pieces: readonly Piece[];
  readonly size: number;
  constructor(
    handle: number,
    source: { readonly address: number; readonly size: number } | readonly Piece[],
    override readonly dispose: () => Promise<void>,
    permanent = false,
  ) {
    super(handle, permanent);
    this.pieces = "address" in source ? [{ owner: this, ...source }] : source;
    this.size = this.pieces.reduce((total, piece) => total + piece.size, 0);
  }
}
const isData = (object: DispatchObject): object is DispatchData => object instanceof DispatchData;

/** The pieces of a range, in order. */
function slice(data: DispatchData, offset: number, length: number): Piece[] {
  const result: Piece[] = [];
  let start = 0;
  for (const piece of data.pieces) {
    const from = Math.max(0, offset - start),
      to = Math.min(piece.size, offset + length - start);
    if (from < to) result.push({ ...piece, address: piece.address + from, size: to - from });
    start += piece.size;
  }
  return result;
}

class DataObjects {
  readonly empty: DispatchData;
  /** A variable holding the block that stands for free(). */
  readonly freeVariable: number;
  readonly #freeBlock: number;
  constructor(private readonly context: DispatchContext) {
    const { heap } = context.objects;
    this.empty = context.objects.create(
      (handle) => new DispatchData(handle, [], async () => undefined, true),
    );
    this.freeVariable = heap.zero(POINTER_BYTES);
    this.#freeBlock = heap.zero(FREE_BLOCK_BYTES);
    write32(context.cpu, this.freeVariable, this.#freeBlock);
  }
  at(handle: number): DispatchData {
    const data = this.context.objects.find(handle, isData);
    if (!data) throw new Error("Invalid guest dispatch data");
    return data;
  }
  retained(data: DispatchData): number {
    this.context.lifetime.retain(data);
    return data.handle;
  }
  /** Bytes in a heap block that goes with the object. */
  private owned(address: number, size: number): DispatchData {
    const { objects } = this.context;
    return objects.create(
      (handle) =>
        new DispatchData(handle, { address, size }, async () => objects.heap.free(address)),
    );
  }
  private copy(pieces: readonly Piece[], size: number): DispatchData {
    const address = this.context.objects.heap.alloc(size);
    if (!address) throw new Error("Guest dispatch data allocation failed");
    let at = address;
    for (const piece of pieces) {
      move(this.context.cpu, at, piece.address, piece.size);
      at += piece.size;
    }
    return this.owned(address, size);
  }
  /** An object over pieces of others, each of which it retains. */
  compose(pieces: readonly Piece[]): DispatchData {
    const { objects, lifetime } = this.context;
    for (const { owner } of pieces) lifetime.retain(owner);
    return objects.create(
      (handle) =>
        new DispatchData(handle, pieces, async () => {
          for (const { owner } of pieces) await lifetime.release(owner);
        }),
    );
  }
  async create(a: (index: number) => number): Promise<number> {
    const { context } = this,
      { objects, scheduler } = context;
    const [address, size, destructor] = [a(Create.Buffer), a(Create.Size), a(Create.Destructor)];
    const usable = address !== 0 && size !== 0;
    if (!destructor)
      return usable
        ? this.copy([{ owner: this.empty, address, size }], size).handle
        : this.empty.handle;
    if (destructor === this.#freeBlock) {
      if (usable) return this.owned(address, size).handle;
      if (address) objects.heap.free(address);
      return this.empty.handle;
    }
    const queue = a(Create.Queue) ? queueAt(context, a(Create.Queue)) : scheduler.defaultQueue,
      job = await copiedBlock(context, destructor);
    const destroy = async (): Promise<void> =>
      scheduler.post(queue, context.lifetime.holding(queue, jobWork(context, job)));
    if (!usable) {
      await destroy();
      return this.empty.handle;
    }
    context.lifetime.retain(queue);
    return objects.create(
      (handle) =>
        new DispatchData(handle, { address, size }, async () => {
          await destroy();
          await context.lifetime.release(queue);
        }),
    ).handle;
  }
  subrange(data: DispatchData, offset: number, length: number): number {
    if (offset >= data.size || !length) return this.empty.handle;
    const size = Math.min(length, data.size - offset);
    if (size === data.size) return this.retained(data);
    return this.compose(slice(data, offset, size)).handle;
  }
  /** One contiguous buffer: the object's own when it has a single piece, a copy otherwise. */
  map(data: DispatchData): DispatchData {
    if (data.pieces.length > 1) return this.copy(data.pieces, data.size);
    this.context.lifetime.retain(data);
    return data;
  }
}

/** Calls a block for each piece until it returns false; the block sees a region only during the call. */
async function apply(
  context: DispatchContext,
  objects: DataObjects,
  data: DispatchData,
  block: number,
) {
  const { fn, arg } = blockInPlace(context, block);
  let offset = 0;
  for (const piece of data.pieces) {
    const region = objects.compose([piece]);
    try {
      const more = await context.nested(fn, [
        arg,
        region.handle,
        offset,
        piece.address,
        piece.size,
      ]);
      if (!(Number(more) & BOOLEAN_MASK)) return 0;
    } finally {
      await context.lifetime.release(region);
    }
    offset += piece.size;
  }
  return 1;
}
/** dispatch_data_t: immutable buffers that are joined and cut without copying. */
export function dataImports(context: DispatchContext) {
  const objects = new DataObjects(context),
    { cpu } = context;
  const store = (address: number, value: number): void => {
    if (address) write32(cpu, address, value);
  };
  const funcs: Record<string, GuestImport> = {
    _dispatch_data_create: (a) => objects.create(a),
    _dispatch_data_get_size: (a) => objects.at(a(0)).size,
    _dispatch_data_create_map: (a) => {
      const mapped = objects.map(objects.at(a(Mapping.Data)));
      store(a(Mapping.Buffer), mapped.pieces[0]?.address ?? 0);
      store(a(Mapping.Size), mapped.size);
      return mapped.handle;
    },
    _dispatch_data_create_concat: (a) => {
      const [first, second] = [objects.at(a(0)), objects.at(a(1))];
      if (!first.size) return objects.retained(second);
      if (!second.size) return objects.retained(first);
      return objects.compose([...first.pieces, ...second.pieces]).handle;
    },
    _dispatch_data_create_subrange: (a) =>
      objects.subrange(objects.at(a(Range.Data)), a(Range.Offset), a(Range.Length)),
    _dispatch_data_apply: (a) => apply(context, objects, objects.at(a(0)), a(1)),
    _dispatch_data_copy_region: (a) => {
      const data = objects.at(a(Region.Data));
      let start = 0;
      for (const piece of data.pieces) {
        if (a(Region.Location) < start + piece.size) {
          store(a(Region.Offset), start);
          return objects.subrange(data, start, piece.size);
        }
        start += piece.size;
      }
      store(a(Region.Offset), data.size);
      return objects.empty.handle;
    },
  };
  const data = new Map([
    [EMPTY_DATA, objects.empty.handle],
    [FREE_DESTRUCTOR, objects.freeVariable],
  ]);
  return { funcs, data };
}
