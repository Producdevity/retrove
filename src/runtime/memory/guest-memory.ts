import { GuestLayout } from "./guest-layout";
const PAGE = 4096;
const HEAP_BASE: number = GuestLayout.HeapBase;
const HEAP_LIMIT: number = GuestLayout.HeapLimit;
export const HEAP_ALIGNMENT = 16;
/** Freed blocks up to this size wait in per-size stacks; the game frees and reallocates them constantly. */
export const SMALL_BLOCK_LIMIT = 256;
const SMALL_SCAN_LIMIT = 64;
const STRING_CHUNK = 256;
const STRING_LIMIT = 0x100000;
const COPY_CHUNK = 65536;
const WORD_BYTES = 4;
const BYTE_BITS = 8;
const Byte = { Second: 1, Third: 2, Fourth: 3 } as const;
const READ_WRITE = 3;
const HEX = 16;
const decoder = new TextDecoder();
const encoder = new TextEncoder();

export interface GuestMemory {
  read(address: number, size: number): Uint8Array;
  write(address: number, bytes: Uint8Array): void;
  /** CPUs with direct access to guest pages read words without a copy. */
  read32?(address: number): number;
  // The same CPUs change guest memory in place and find a string's end there.
  write32?(address: number, value: number): void;
  fill?(address: number, value: number, size: number): void;
  move?(target: number, source: number, size: number): void;
  /** Bytes before the first NUL, or -1 without one in `limit` bytes. */
  stringLength?(address: number, limit: number): number;
  /** Bytes to read before anything else runs, a view of guest memory where that is possible. */
  peek?(address: number, size: number): Uint8Array;
}
export interface MappableMemory extends GuestMemory {
  map(address: number, size: number, permissions: number): void;
}
interface FreeBlock {
  address: number;
  size: number;
}
/** Guest addresses the heap must never hand out, such as executable segments linked inside its range. */
export interface ReservedRange {
  readonly address: number;
  readonly size: number;
}

export function read32(cpu: GuestMemory, address: number): number {
  if (cpu.read32) return cpu.read32(address);
  const bytes = cpu.read(address, WORD_BYTES);
  return (
    ((bytes[0] ?? 0) |
      ((bytes[Byte.Second] ?? 0) << BYTE_BITS) |
      ((bytes[Byte.Third] ?? 0) << (BYTE_BITS * Byte.Third)) |
      ((bytes[Byte.Fourth] ?? 0) << (BYTE_BITS * Byte.Fourth))) >>>
    0
  );
}

export function write32(cpu: GuestMemory, address: number, value: number): void {
  if (cpu.write32) {
    cpu.write32(address, value);
    return;
  }
  const bytes = new Uint8Array(WORD_BYTES);
  new DataView(bytes.buffer).setUint32(0, value, true);
  cpu.write(address, bytes);
}

/** Guest bytes for immediate reading; the next guest or host write may change them. */
export function peek(cpu: GuestMemory, address: number, size: number): Uint8Array {
  return cpu.peek ? cpu.peek(address, size) : cpu.read(address, size);
}

function unterminated(address: number): Error {
  return new Error(`Unterminated guest string at 0x${address.toString(HEX)}`);
}

export function readCStringBytes(
  cpu: GuestMemory,
  address: number,
  limit = STRING_LIMIT,
): Uint8Array {
  if (cpu.stringLength) {
    const size = cpu.stringLength(address, limit);
    if (size < 0) throw unterminated(address);
    return cpu.read(address, size);
  }
  const parts: Uint8Array[] = [];
  let length = 0;
  while (length < limit) {
    const position = address + length;
    const chunk = cpu.read(
      position,
      Math.min(STRING_CHUNK, PAGE - (position % PAGE), limit - length),
    );
    const end = chunk.indexOf(0);
    const part = end === -1 ? chunk : chunk.subarray(0, end);
    parts.push(part);
    length += part.length;
    if (end !== -1) {
      const output = new Uint8Array(length);
      let offset = 0;
      for (const piece of parts) {
        output.set(piece, offset);
        offset += piece.length;
      }
      return output;
    }
  }
  throw unterminated(address);
}

export function readString(cpu: GuestMemory, address: number): string {
  if (cpu.stringLength) {
    const size = cpu.stringLength(address, STRING_LIMIT);
    if (size < 0) throw unterminated(address);
    return decoder.decode(peek(cpu, address, size));
  }
  return decoder.decode(readCStringBytes(cpu, address));
}

export function fill(cpu: GuestMemory, address: number, value: number, size: number): void {
  if (cpu.fill) {
    if (size) cpu.fill(address, value, size);
    return;
  }
  const block = new Uint8Array(Math.min(size, COPY_CHUNK)).fill(value);
  for (let offset = 0; offset < size; offset += block.length)
    cpu.write(address + offset, block.subarray(0, Math.min(size - offset, block.length)));
}

export function move(cpu: GuestMemory, target: number, source: number, size: number): void {
  if (cpu.move) {
    if (size > 0) cpu.move(target, source, size);
    return;
  }
  const backward = target > source && target < source + size;
  for (let copied = 0; copied < size;) {
    const count = Math.min(size - copied, COPY_CHUNK);
    const offset = backward ? size - count - copied : copied;
    cpu.write(target + offset, cpu.read(source + offset, count));
    copied += count;
  }
}
/** The size `Heap.alloc` gives a request of `bytes`: zero bytes still take one granule. */
export const blockSize = (bytes: number): number =>
  Math.ceil(Math.max(1, bytes) / HEAP_ALIGNMENT) * HEAP_ALIGNMENT;

export class Heap {
  readonly live = new Map<number, number>();
  #next = HEAP_BASE;
  #mapped = HEAP_BASE;
  readonly #free: FreeBlock[] = [];
  readonly #small = new Map<number, number[]>();
  readonly #cpu: MappableMemory;
  readonly #reserved: readonly { readonly start: number; readonly end: number }[];

  constructor(cpu: MappableMemory, reserved: readonly ReservedRange[] = []) {
    this.#cpu = cpu;
    this.#reserved = reserved
      .map(({ address, size }) => ({
        start: Math.floor(address / PAGE) * PAGE,
        end: Math.ceil((address + size) / PAGE) * PAGE,
      }))
      .filter(({ end }) => end > HEAP_BASE)
      .sort((a, b) => a.start - b.start);
  }

  get next(): number {
    return this.#next;
  }

  /** The bytes the heap has taken for its blocks, used and free. */
  get reservedBytes(): number {
    return this.#mapped - HEAP_BASE;
  }

  alloc(bytes: number, alignment = HEAP_ALIGNMENT): number {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > HEAP_LIMIT - HEAP_BASE) return 0;
    const size = blockSize(bytes);
    const small = size <= SMALL_BLOCK_LIMIT && alignment <= HEAP_ALIGNMENT;
    const reused = small ? this.#small.get(size)?.pop() : undefined;
    if (reused !== undefined) {
      this.live.set(reused, size);
      return reused;
    }
    // Small sizes recycle through their own stacks; a fragmented free list is not worth scanning for them.
    const fresh = () => this.#grow(size, alignment);
    const address =
      small && this.#free.length > SMALL_SCAN_LIMIT
        ? fresh() || this.#firstFit(size, alignment)
        : this.#firstFit(size, alignment) || fresh();
    if (address) this.live.set(address, size);
    return address;
  }

  #firstFit(size: number, alignment: number): number {
    const align = (pointer: number) => Math.ceil(pointer / alignment) * alignment;
    const index = this.#free.findIndex(
      (block) => align(block.address) + size <= block.address + block.size,
    );
    const block = this.#free[index];
    return block ? this.#takeFree(index, block, align(block.address), size) : 0;
  }

  free(address: number): void {
    if (!address) return;
    const size = this.live.get(address);
    if (size === undefined) throw new Error(`Invalid guest free at 0x${address.toString(HEX)}`);
    this.live.delete(address);
    if (size > SMALL_BLOCK_LIMIT) return this.#addFree(address, size);
    const stack = this.#small.get(size);
    if (stack) stack.push(address);
    else this.#small.set(size, [address]);
  }

  zero(bytes: number): number {
    const address = this.alloc(bytes);
    if (address && bytes) fill(this.#cpu, address, 0, bytes);
    return address;
  }

  string(value: string): number {
    const bytes = encoder.encode(`${value}\0`);
    const address = this.alloc(bytes.length);
    if (!address) throw new Error("Guest heap exhausted");
    this.#cpu.write(address, bytes);
    return address;
  }

  #takeFree(index: number, block: FreeBlock, address: number, size: number): number {
    const suffix = block.address + block.size - address - size;
    const pieces: FreeBlock[] = [];
    if (address > block.address)
      pieces.push({ address: block.address, size: address - block.address });
    if (suffix) pieces.push({ address: address + size, size: suffix });
    this.#free.splice(index, 1, ...pieces);
    return address;
  }

  #grow(size: number, alignment: number): number {
    const aligned = () => Math.ceil(this.#next / alignment) * alignment;
    let address = aligned();
    for (const hole of this.#reserved) {
      if (address >= hole.end || address + size <= hole.start) continue;
      this.#skip(hole);
      address = aligned();
    }
    if (address + size > HEAP_LIMIT) return 0;
    const end = Math.ceil((address + size) / PAGE) * PAGE;
    if (end > this.#mapped) this.#cpu.map(this.#mapped, end - this.#mapped, READ_WRITE);
    if (address > this.#next) this.#addFree(this.#next, address - this.#next);
    this.#mapped = end;
    this.#next = address + size;
    return address;
  }

  #skip(hole: { readonly start: number; readonly end: number }): void {
    if (hole.start > this.#mapped)
      this.#cpu.map(this.#mapped, hole.start - this.#mapped, READ_WRITE);
    if (hole.start > this.#next) this.#addFree(this.#next, hole.start - this.#next);
    this.#next = Math.max(this.#next, hole.end);
    this.#mapped = Math.max(this.#mapped, hole.end);
  }

  #addFree(address: number, size: number): void {
    let at = this.#free.findIndex((block) => block.address > address);
    if (at < 0) at = this.#free.length;
    this.#free.splice(at, 0, { address, size });
    for (let index = Math.max(0, at - 1); index < this.#free.length - 1 && index <= at;) {
      const left = this.#free[index],
        right = this.#free[index + 1];
      if (left && right && left.address + left.size === right.address) {
        left.size += right.size;
        this.#free.splice(index + 1, 1);
      } else index++;
    }
  }
}
