import { WORD_BYTES } from "../abi/scalars";
import { Argument, type FoundationHost, type GuestArguments } from "../objc/host";
import type { StructureRegistrar } from "../objc/registrars";

const VALUE_CLASS = "NSValue";
const Encoding = { Pointer: "^v", Object: "@" } as const;
const Point = "{CGPoint=ff}";
const Size = "{CGSize=ff}";
/** Boxed structures: name and type encoding. */
const STRUCTURES = [
  ["CGPoint", Point],
  ["CGSize", Size],
  ["CGRect", `{CGRect=${Point}${Size}}`],
  ["CGAffineTransform", "{CGAffineTransform=ffffff}"],
  ["CATransform3D", "{CATransform3D=ffffffffffffffff}"],
  ["UIEdgeInsets", "{UIEdgeInsets=ffff}"],
] as const;
/** Every field is one word, so the fields left after the struct names are the size. */
const fieldCount = (encoding: string): number =>
  encoding.startsWith("{") ? encoding.replaceAll(/\{\w+=|\}/g, "").length : 1;
const RANGE = ["valueWithRange:", "rangeValue", "{_NSRange=II}"] as const;

interface Box {
  readonly words: readonly number[];
  readonly encoding: string;
}
interface ValueHost extends FoundationHost {
  readonly structure: StructureRegistrar;
  cString(value: string): number;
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
    const pointer = this.host.alloc(klass);
    const words = Array.from({ length: fieldCount(encoding) }, (_, index) => args(index));
    this.#values.set(pointer, { words, encoding });
    return this.host.autorelease(pointer);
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
    values.store(args(Argument.First), values.get(self).words),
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
