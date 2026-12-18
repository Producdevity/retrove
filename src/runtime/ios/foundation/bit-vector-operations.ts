import { Argument, type GuestArguments, type HostResult } from "../objc/host";
import { bitAt, byteSize, clearTail, resize, writeBit, type Vector } from "./bit-vector-bits";

const NOT_FOUND = -1;
const FULL_BYTE = 0xff;
export type Functions = Record<string, (args: GuestArguments) => HostResult>;
export interface Span {
  readonly value: Vector;
  readonly start: number;
  readonly end: number;
}
export interface VectorAccess {
  /** The vector, its first bit and one past its last for the CFRange argument at `first`. */
  readonly span: (pointer: number, a: GuestArguments, first: number) => Span;
  readonly editable: (pointer: number) => Vector;
  readonly indexed: (pointer: number, index: number) => Vector;
  readonly count: (value: number) => number;
  readonly writeBytes: (address: number, bytes: Uint8Array) => void;
}

/** Operations on a CFBitVector's bits; ranges are CFRange arguments and the bit is the fourth argument. */
export function bitVectorOperations(access: VectorAccess): Functions {
  const span = access.span;
  const editable = access.editable;
  const bitArgument = (a: GuestArguments): number => (a(Argument.Fourth) ? 1 : 0);
  const find =
    (backwards: boolean) =>
    (a: GuestArguments): number => {
      const { value, start, end } = span(a(0), a, 1);
      for (let step = start; step < end; step++) {
        const index = backwards ? end - 1 - (step - start) : step;
        if (bitAt(value, index) === bitArgument(a)) return index;
      }
      return NOT_FOUND;
    };
  const each = (a: GuestArguments, visit: (value: Vector, index: number) => void): void => {
    const { value, start, end } = span(a(0), a, 1);
    for (let index = start; index < end; index++) visit(value, index);
  };
  return {
    _CFBitVectorGetFirstIndexOfBit: find(false),
    _CFBitVectorGetLastIndexOfBit: find(true),
    _CFBitVectorContainsBit: (a) => Number(find(false)(a) !== NOT_FOUND),
    _CFBitVectorGetCountOfBit: (a) => {
      let total = 0;
      each(a, (value, index) => {
        if (bitAt(value, index) === bitArgument(a)) total++;
      });
      return total;
    },
    _CFBitVectorGetBits: (a) => {
      const { value, start, end } = span(a(0), a, 1);
      const out: Vector = {
        bytes: new Uint8Array(byteSize(end - start)),
        count: end - start,
        mutable: true,
      };
      for (let index = start; index < end; index++)
        writeBit(out, index - start, bitAt(value, index));
      access.writeBytes(a(Argument.Fourth), out.bytes);
    },
    _CFBitVectorSetBitAtIndex: (a) => {
      const value = access.indexed(a(0), a(1));
      if (!value.mutable) throw new Error("Cannot mutate an immutable CFBitVector.");
      writeBit(value, a(1), a(Argument.Third));
    },
    _CFBitVectorFlipBitAtIndex: (a) => {
      const value = access.indexed(a(0), a(1));
      editable(a(0));
      writeBit(value, a(1), bitAt(value, a(1)) ^ 1);
    },
    _CFBitVectorFlipBits: (a) => {
      editable(a(0));
      each(a, (value, index) => writeBit(value, index, bitAt(value, index) ^ 1));
    },
    _CFBitVectorSetBits: (a) => {
      editable(a(0));
      each(a, (value, index) => writeBit(value, index, a(Argument.Fourth)));
    },
    _CFBitVectorSetAllBits: (a) => {
      const value = editable(a(0));
      value.bytes.fill(a(1) ? FULL_BYTE : 0);
      clearTail(value);
    },
    _CFBitVectorSetCount: (a) => resize(editable(a(0)), access.count(a(1))),
  };
}
