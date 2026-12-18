import { Argument, type FoundationHost } from "../objc/host";
import { bitAt, byteSize, clearTail, describe, hashOf, type Vector } from "./bit-vector-bits";
import { bitVectorOperations, type Functions, type VectorAccess } from "./bit-vector-operations";

const CLASS = "CFBitVector";
const CF_INDEX_MAXIMUM = 0x7fffffff;
interface BitVectorHost extends FoundationHost {
  readonly readBytes: (address: number, count: number) => Uint8Array;
  readonly writeBytes: (address: number, bytes: Uint8Array) => void;
}

export function bitVectorFunctions(host: BitVectorHost): Functions {
  const klass = host.hostClass(CLASS, "NSObject"),
    vectors = new Map<number, Vector>();
  const get = (pointer: number): Vector => {
    const value = vectors.get(pointer);
    if (!value) throw new Error("Invalid CFBitVector.");
    return value;
  };
  const count = (value: number): number => {
    if (!Number.isInteger(value) || value < 0 || value > CF_INDEX_MAXIMUM)
      throw new RangeError("Invalid CFBitVector size.");
    return value;
  };
  const create = (allocator: number, value: Vector): number => {
    if (allocator) throw new Error("Custom CFBitVector allocator is unsupported.");
    const pointer = host.alloc(klass);
    vectors.set(pointer, value);
    return pointer;
  };
  const copy = (allocator: number, pointer: number, mutable: boolean): number => {
    const value = get(pointer);
    return create(allocator, { bytes: value.bytes.slice(), count: value.count, mutable });
  };
  const access: VectorAccess = {
    count,
    writeBytes: (address, bytes) => host.writeBytes(address, bytes),
    indexed: (pointer, index) => {
      const value = get(pointer);
      if (!Number.isInteger(index) || index < 0 || index >= value.count)
        throw new RangeError("CFBitVector index is out of bounds.");
      return value;
    },
    editable: (pointer) => {
      const value = get(pointer);
      if (!value.mutable) throw new Error("Cannot mutate an immutable CFBitVector.");
      return value;
    },
    span: (pointer, a, first) => {
      const [value, start, length] = [get(pointer), a(first), a(first + 1)];
      if (start < 0 || length < 0 || start + length > value.count)
        throw new RangeError("CFBitVector range is out of bounds.");
      return { value, start, end: start + length };
    },
  };
  installMethods(host, vectors, get);
  return {
    ...bitVectorOperations(access),
    _CFBitVectorCreate: (args) => {
      const size = count(args(Argument.Third)),
        length = byteSize(size);
      if (!args(1) && length) throw new Error("Missing CFBitVector bytes.");
      return create(
        args(0),
        clearTail({
          bytes: length ? host.readBytes(args(1), length).slice() : new Uint8Array(),
          count: size,
          mutable: false,
        }),
      );
    },
    _CFBitVectorCreateMutable: (args) => {
      count(args(1));
      return create(args(0), { bytes: new Uint8Array(), count: 0, mutable: true });
    },
    _CFBitVectorCreateCopy: (args) => copy(args(0), args(1), false),
    _CFBitVectorCreateMutableCopy: (args) => {
      count(args(1));
      return copy(args(0), args(Argument.Third), true);
    },
    _CFBitVectorGetCount: (args) => get(args(0)).count,
    _CFBitVectorGetBitAtIndex: (args) => bitAt(access.indexed(args(0), args(1)), args(1)),
  };
}

function installMethods(
  host: BitVectorHost,
  vectors: Map<number, Vector>,
  get: (pointer: number) => Vector,
): void {
  host.method(CLASS, false, "dealloc", (self) => {
    vectors.delete(self);
    host.destroy(self);
  });
  host.method(CLASS, false, "hash", (self) => hashOf(get(self)));
  host.method(CLASS, false, "isEqual:", (self, a) => {
    const [mine, other] = [get(self), vectors.get(a(0))];
    return Number(
      !!other &&
        mine.count === other.count &&
        mine.bytes.every((byte, index) => byte === other.bytes[index]),
    );
  });
  host.method(CLASS, false, "description", (self) =>
    host.autorelease(host.string(describe(get(self), self))),
  );
}
