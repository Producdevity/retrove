import { WORD_BYTES } from "../abi/scalars";
import { Argument, type FoundationHost, type GuestArguments } from "../objc/host";
import { typeSize } from "../objc/invocation/encoding";
import type { StructureRegistrar } from "../objc/registrars";

const VALUE_CLASS = "NSValue";
const Encoding = { Pointer: "^v", Object: "@" } as const;
const Point = "{CGPoint=ff}";
const Size = "{CGSize=ff}";
const Time = "{CMTime=qiIq}";
const TimeRange = `{CMTimeRange=${Time}${Time}}`;
/** Boxed structures: name and type encoding. */
const STRUCTURES = [
  ["CGPoint", Point],
  ["CGSize", Size],
  ["CGRect", `{CGRect=${Point}${Size}}`],
  ["CGAffineTransform", "{CGAffineTransform=ffffff}"],
  ["CATransform3D", "{CATransform3D=ffffffffffffffff}"],
  ["UIEdgeInsets", "{UIEdgeInsets=ffff}"],
  ["UIOffset", "{UIOffset=ff}"],
  ["CGVector", "{CGVector=ff}"],
  ["CMTime", Time],
  ["CMTimeRange", TimeRange],
  ["CMTimeMapping", `{CMTimeMapping=${TimeRange}${TimeRange}}`],
] as const;
const RANGE = ["valueWithRange:", "rangeValue", "{_NSRange=II}"] as const;

interface Box {
  readonly words: readonly number[];
  readonly encoding: string;
}
interface ValueHost extends FoundationHost {
  readonly structure: StructureRegistrar;
  cString(value: string): number;
  readCString(pointer: number): string;
  readBytes(address: number, length: number): Uint8Array;
  writeBytes(address: number, bytes: Uint8Array): void;
}

class BoxedValues {
  readonly #values = new Map<number, Box>();
  constructor(private readonly host: ValueHost) {}

  find(self: number): Box | undefined {
    return this.#values.get(self);
  }
  get(self: number): Box {
    const box = this.#values.get(self);
    if (!box) throw new Error("NSValue has no supported boxed value.");
    return box;
  }
  typed(self: number, encoding: string): readonly number[] {
    const box = this.get(self);
    if (box.encoding !== encoding) throw new Error("NSValue has a different boxed type.");
    return box.words;
  }
  create(klass: number, args: GuestArguments, encoding: string): number {
    const length = Math.ceil(typeSize(encoding) / WORD_BYTES);
    const words = Array.from({ length }, (_, index) => args(index) >>> 0);
    return this.host.autorelease(this.set(this.host.alloc(klass), { words, encoding }));
  }
  set(self: number, box: Box): number {
    this.#values.set(self, box);
    return self;
  }
  /** Boxes a guest value of any encoded type. */
  box(self: number, source: number, encoding: string): number {
    const size = typeSize(encoding),
      bytes = new Uint8Array(Math.ceil(size / WORD_BYTES) * WORD_BYTES);
    bytes.set(this.host.readBytes(source, size));
    return this.set(self, { words: [...new Uint32Array(bytes.buffer)], encoding });
  }
  unbox(self: number, destination: number): void {
    const { words, encoding } = this.get(self);
    const bytes = new Uint8Array(Uint32Array.from(words).buffer);
    this.host.writeBytes(destination, bytes.subarray(0, typeSize(encoding)));
  }
  store(destination: number, words: readonly number[]): void {
    words.forEach((word, index) => this.host.write(destination + index * WORD_BYTES, word));
  }
  forget(self: number): void {
    this.#values.delete(self);
  }
}

function installBoxing(host: ValueHost, values: BoxedValues): void {
  for (const [factory, getter, encoding] of [
    ["valueWithPointer:", "pointerValue", Encoding.Pointer],
    ["valueWithNonretainedObject:", "nonretainedObjectValue", Encoding.Object],
  ] as const) {
    host.method(VALUE_CLASS, true, factory, (klass, args) => values.create(klass, args, encoding));
    host.method(VALUE_CLASS, false, getter, (self) => values.typed(self, encoding)[0] ?? 0);
  }
  for (const [factory, getter, encoding] of [
    ...STRUCTURES.map(([name, type]) => [`valueWith${name}:`, `${name}Value`, type] as const),
    RANGE,
  ]) {
    host.method(VALUE_CLASS, true, factory, (klass, args) => values.create(klass, args, encoding));
    host.structure(
      VALUE_CLASS,
      false,
      getter,
      Object.assign(
        (self: number, _args: GuestArguments, destination: number) =>
          values.store(destination, values.typed(self, encoding)),
        { stret: true as const },
      ),
    );
  }
}

export function installValues(host: ValueHost): void {
  host.hostClass(VALUE_CLASS, "NSObject");
  const values = new BoxedValues(host);
  const encodings = new Map<string, number>();
  installBoxing(host, values);
  host.method(VALUE_CLASS, false, "getValue:", (self, args) =>
    values.unbox(self, args(Argument.First)),
  );
  for (const selector of ["valueWithBytes:objCType:", "value:withObjCType:"])
    host.method(VALUE_CLASS, true, selector, (cls, args) =>
      host.autorelease(
        values.box(host.alloc(cls), args(Argument.First), host.readCString(args(Argument.Second))),
      ),
    );
  host.method(VALUE_CLASS, false, "initWithBytes:objCType:", (self, args) =>
    values.box(self, args(Argument.First), host.readCString(args(Argument.Second))),
  );
  host.method(VALUE_CLASS, false, "objCType", (self) => {
    const encoding = values.get(self).encoding;
    let pointer = encodings.get(encoding);
    if (pointer === undefined) {
      pointer = host.cString(encoding);
      encodings.set(encoding, pointer);
    }
    return pointer;
  });
  for (const name of ["copy", "copyWithZone:"])
    host.method(VALUE_CLASS, false, name, (self) => host.retain(self));
  host.method(VALUE_CLASS, false, "isEqualToValue:", (self, args) => {
    if (self === args(Argument.First)) return 1;
    const left = values.get(self),
      right = values.find(args(Argument.First));
    return Number(
      left.encoding === right?.encoding &&
        left.words.every((word, index) => word === right.words[index]),
    );
  });
  host.method(VALUE_CLASS, false, "dealloc", (self) => {
    values.forget(self);
    host.destroy(self);
  });
}
