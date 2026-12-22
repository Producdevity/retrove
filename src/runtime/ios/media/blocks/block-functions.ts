import { WORD_BYTES } from "../../abi/scalars";
import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { Argument as Arguments } from "../../libc/float-words";
import type { MediaHost } from "../objects/media-host";
import { BlockFlag, BlockStatus } from "./block-buffers";
import type { Block, BlockBuffers, BlockSource } from "./block-buffers";

const SourceWord = { Allocate: 1, Free: 2, Context: 3 } as const;
/** Argument words of a memory block, counted from the word that names its address. */
const MemoryWord = {
  Address: 0,
  BlockLength: 1,
  Allocator: 2,
  Source: 3,
  Offset: 4,
  DataLength: 5,
  Flags: 6,
  Result: 7,
} as const;
/** Argument words of a buffer reference, counted from the word that names the buffer. */
const ReferenceWord = { Target: 0, Offset: 1, Length: 2, Flags: 3, Result: 4 } as const;
const ContiguousWord = {
  Buffer: 1,
  Allocator: 2,
  Source: 3,
  Offset: 4,
  Length: 5,
  Flags: 6,
  Result: 7,
} as const;

function readSource(host: MediaHost, address: number): BlockSource | undefined {
  if (!address) return undefined;
  const word = (index: number) => host.read(address + index * WORD_BYTES);
  return {
    allocate: word(SourceWord.Allocate),
    free: word(SourceWord.Free),
    context: word(SourceWord.Context),
  };
}

/** Appends the memory block that the arguments from `first` describe. */
async function appendMemory(
  host: MediaHost,
  buffers: BlockBuffers,
  buffer: number,
  a: (word: number) => number,
): Promise<number> {
  const length = a(MemoryWord.BlockLength),
    offset = a(MemoryWord.Offset),
    dataLength = a(MemoryWord.DataLength),
    source = readSource(host, a(MemoryWord.Source));
  if (!length) return BlockStatus.BadLength;
  if (offset > length) return BlockStatus.BadOffset;
  if (dataLength > length - offset) return BlockStatus.BadLength;
  if (source && !source.allocate && !a(MemoryWord.Address)) return BlockStatus.BadCustomBlockSource;
  const block: Block = {
    address: a(MemoryWord.Address),
    length,
    allocator: a(MemoryWord.Allocator) || host.defaultAllocator(),
    source,
  };
  if (a(MemoryWord.Flags) & BlockFlag.AssureMemoryNow) {
    const status = await buffers.allocate(block);
    if (status !== BlockStatus.Ok) return status;
  }
  buffers.append(buffer, { block, offset, length: dataLength });
  return BlockStatus.Ok;
}

/** Appends a reference to part of another buffer, or to all that follows the offset. */
function appendReference(
  buffers: BlockBuffers,
  buffer: number,
  a: (word: number) => number,
): number {
  const target = a(ReferenceWord.Target),
    offset = a(ReferenceWord.Offset);
  if (!buffers.exists(target) || target === buffer) return BlockStatus.BadPointer;
  const length = a(ReferenceWord.Length) || Math.max(buffers.length(target) - offset, 0);
  if (!(a(ReferenceWord.Flags) & BlockFlag.PermitEmptyReference)) {
    const status = buffers.check(target, offset, length);
    if (status !== BlockStatus.Ok) return status;
  }
  buffers.append(buffer, { buffer: target, offset, length });
  return BlockStatus.Ok;
}

function creationFunctions(
  host: MediaHost,
  buffers: BlockBuffers,
): Record<string, CoreFoundationFunction> {
  /** Creates a buffer, fills it, and hands it out only when that worked. */
  const create = async (
    allocator: number,
    result: number,
    fill: (buffer: number) => number | Promise<number>,
  ): Promise<number> => {
    if (!result) return BlockStatus.BadPointer;
    if (allocatorDenied(host, allocator)) return BlockStatus.StructureAllocationFailed;
    const buffer = buffers.create(),
      status = await fill(buffer);
    if (status === BlockStatus.Ok) host.write(result, buffer);
    else await host.release(buffer);
    return status;
  };
  const after = (a: Arguments, first: number) => (word: number) => a(first + word);
  return {
    _CMBlockBufferCreateEmpty: (a) => create(a(0), a(MemoryWord.Source), () => BlockStatus.Ok),
    _CMBlockBufferCreateWithMemoryBlock: (a) =>
      create(a(0), a(1 + MemoryWord.Result), (buffer) =>
        appendMemory(host, buffers, buffer, after(a, 1)),
      ),
    _CMBlockBufferCreateWithBufferReference: (a) =>
      create(a(0), a(1 + ReferenceWord.Result), (buffer) =>
        appendReference(buffers, buffer, after(a, 1)),
      ),
    _CMBlockBufferAppendMemoryBlock: (a) =>
      buffers.exists(a(0))
        ? appendMemory(host, buffers, a(0), after(a, 1))
        : BlockStatus.BadPointer,
    _CMBlockBufferAppendBufferReference: (a) =>
      buffers.exists(a(0)) ? appendReference(buffers, a(0), after(a, 1)) : BlockStatus.BadPointer,
    _CMBlockBufferCreateContiguous: (a) =>
      create(a(0), a(ContiguousWord.Result), async (buffer) => {
        const from = a(ContiguousWord.Buffer),
          offset = a(ContiguousWord.Offset),
          length = a(ContiguousWord.Length) || Math.max(buffers.length(from) - offset, 0),
          status = buffers.check(from, offset, length);
        if (status !== BlockStatus.Ok) return status;
        const copies = a(ContiguousWord.Flags) & BlockFlag.AlwaysCopyData;
        if (!copies && buffers.spans(from, offset, length).length === 1) {
          buffers.append(buffer, { buffer: from, offset, length });
          return BlockStatus.Ok;
        }
        const bytes = buffers.read(from, offset, length);
        if (!bytes) return BlockStatus.Unallocated;
        const block: Block = {
          address: 0,
          length,
          allocator: a(ContiguousWord.Allocator) || host.defaultAllocator(),
          source: readSource(host, a(ContiguousWord.Source)),
        };
        const allocated = await buffers.allocate(block);
        if (allocated !== BlockStatus.Ok) return allocated;
        host.cpu.write(block.address, bytes);
        buffers.append(buffer, { block, offset: 0, length });
        return BlockStatus.Ok;
      }),
    _CMBlockBufferAssureBlockMemory: (a) => buffers.assure(a(0)),
  };
}

const AccessWord = { Offset: 1, Length: 2, Temporary: 3, Result: 4 } as const;
const PointerWord = { Offset: 1, LengthAtOffset: 2, TotalLength: 3, Pointer: 4 } as const;
/** The words of the functions that change data, where the buffer follows the source. */
const EditWord = { Source: 0, Buffer: 1, Offset: 2, Length: 3 } as const;

function accessFunctions(
  host: MediaHost,
  buffers: BlockBuffers,
): Record<string, CoreFoundationFunction> {
  const { cpu } = host;
  const store = (address: number, value: number): void => {
    if (address) host.write(address, value);
  };
  const edit = async (a: Arguments, length: number, bytes: () => Uint8Array): Promise<number> => {
    const buffer = a(EditWord.Buffer),
      offset = a(EditWord.Offset),
      status = buffers.check(buffer, offset, length);
    if (status !== BlockStatus.Ok) return status;
    const assured = await buffers.assure(buffer);
    if (assured === BlockStatus.Ok) buffers.write(buffer, offset, bytes());
    return assured;
  };
  return {
    _CMBlockBufferAccessDataBytes: (a) => {
      const offset = a(AccessWord.Offset),
        length = a(AccessWord.Length),
        status = buffers.check(a(0), offset, length);
      store(a(AccessWord.Result), 0);
      if (status !== BlockStatus.Ok) return status;
      const [first, second] = buffers.spans(a(0), offset, length);
      if (first?.block.address && !second) {
        store(a(AccessWord.Result), first.block.address + first.offset);
        return BlockStatus.Ok;
      }
      const bytes = buffers.read(a(0), offset, length);
      if (!bytes) return BlockStatus.Unallocated;
      cpu.write(a(AccessWord.Temporary), bytes);
      store(a(AccessWord.Result), a(AccessWord.Temporary));
      return BlockStatus.Ok;
    },
    _CMBlockBufferCopyDataBytes: (a) => {
      const offset = a(AccessWord.Offset),
        length = a(AccessWord.Length),
        status = buffers.check(a(0), offset, length);
      if (status !== BlockStatus.Ok) return status;
      if (!length) return BlockStatus.BadLength;
      const bytes = buffers.read(a(0), offset, length);
      if (!bytes) return BlockStatus.Unallocated;
      cpu.write(a(AccessWord.Temporary), bytes);
      return BlockStatus.Ok;
    },
    _CMBlockBufferReplaceDataBytes: (a) =>
      edit(a, a(EditWord.Length), () => cpu.read(a(EditWord.Source), a(EditWord.Length))),
    _CMBlockBufferFillDataBytes: (a) => {
      const length =
        a(EditWord.Length) || Math.max(buffers.length(a(EditWord.Buffer)) - a(EditWord.Offset), 0);
      return edit(a, length, () => new Uint8Array(length).fill(a(EditWord.Source)));
    },
    _CMBlockBufferGetDataPointer: (a) => {
      const offset = a(PointerWord.Offset),
        status = buffers.check(a(0), offset, 1);
      if (status !== BlockStatus.Ok) return status;
      const total = buffers.length(a(0)),
        [first] = buffers.spans(a(0), offset, total - offset);
      if (!first?.block.address) return BlockStatus.Unallocated;
      store(a(PointerWord.LengthAtOffset), first.length);
      store(a(PointerWord.TotalLength), total);
      store(a(PointerWord.Pointer), first.block.address + first.offset);
      return BlockStatus.Ok;
    },
    _CMBlockBufferGetDataLength: (a) => buffers.length(a(0)),
    _CMBlockBufferIsRangeContiguous: (a) => {
      const offset = a(AccessWord.Offset),
        length = a(AccessWord.Length) || Math.max(buffers.length(a(0)) - offset, 0);
      return Number(
        buffers.check(a(0), offset, length) === BlockStatus.Ok &&
          buffers.spans(a(0), offset, length).length === 1,
      );
    },
    _CMBlockBufferIsEmpty: (a) => Number(buffers.isEmpty(a(0))),
  };
}

export const blockBufferFunctions = (
  host: MediaHost,
  buffers: BlockBuffers,
): Record<string, CoreFoundationFunction> => ({
  ...creationFunctions(host, buffers),
  ...accessFunctions(host, buffers),
});
