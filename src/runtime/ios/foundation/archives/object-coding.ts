import { doubleFromBigInt, doubleWords, floatBits, floatFromBits } from "../../abi/scalars";
import { Argument, type HostResult } from "../../objc/host";
import type { FoundationObjects } from "../../objc/late-bindings";
import type { structureSender } from "../../objc/structure-send";
import type { ServiceHost } from "../../services/host";
import { ArchiveFormatError } from "./graph";
import { PropertyListCoding } from "./property-list-coding";

export interface CodingHost extends ServiceHost {
  readonly structure: ReturnType<typeof structureSender>;
  readonly values: Pick<FoundationObjects, "property" | "plist">;
  selector(name: string): number;
  selectorName(selector: number): string;
  /** The attributes at an index of an attributed string and where their run ends. */
  attributes(text: number, index: number): Promise<{ value: number; end: number }>;
  /** The type encoding and bytes an NSValue holds. */
  boxed(value: number): Promise<{ encoding: string; bytes: Uint8Array }>;
  /** Initializes an allocated NSValue. */
  box(self: number, bytes: Uint8Array, encoding: string): Promise<number>;
  isKind(object: number, className: string): boolean;
  /** Runs `use` with the address of a guest copy of the bytes. */
  lend<Result>(bytes: Uint8Array, use: (address: number) => Promise<Result>): Promise<Result>;
  bytes(address: number, length: number): Uint8Array;
}
/** How a property travels: its getter's result, its archived form and its setter's argument. */
export type PropertyKind = "object" | "integer" | "long" | "flag" | "float" | "double";

const WORD_BITS = 32;
const longWords = (value: bigint): number[] => [
  Number(BigInt.asUintN(WORD_BITS, value)),
  Number(BigInt.asUintN(WORD_BITS, value >> BigInt(WORD_BITS))),
];
const ENCODERS: Readonly<Record<PropertyKind, string>> = {
  object: "encodeObject:forKey:",
  integer: "encodeInteger:forKey:",
  long: "encodeInt64:forKey:",
  flag: "encodeBool:forKey:",
  float: "encodeFloat:forKey:",
  double: "encodeDouble:forKey:",
};
const DECODERS: Readonly<Record<PropertyKind, string>> = {
  object: "decodeObjectForKey:",
  integer: "decodeIntegerForKey:",
  long: "decodeInt64ForKey:",
  flag: "decodeBoolForKey:",
  float: "decodeFloatForKey:",
  double: "decodeDoubleForKey:",
};
/** A message result as the words that pass the same value on as an argument. */
export function resultWords(value: HostResult, kind: PropertyKind): number[] {
  if (typeof value === "bigint")
    return kind === "double" ? doubleWords(doubleFromBigInt(value)) : longWords(value);
  const word = typeof value === "number" ? value : 0;
  return kind === "long" ? longWords(BigInt(word | 0)) : [word >>> 0];
}

const COUNT_BYTES = 4;
async function handlesPropertyLists(host: CodingHost, coder: number, selector: string) {
  return Boolean(await host.send(coder, "respondsToSelector:", [host.selector(selector)]));
}

/** Writes an object's fields through NSCoder's own messages, so any coder can take them. */
export class ObjectWriter {
  constructor(
    readonly host: CodingHost,
    private readonly coder: number,
  ) {}
  async words(kind: PropertyKind, key: string, words: readonly number[]): Promise<void> {
    await this.host.send(this.coder, ENCODERS[kind], [...words, this.host.string(key)]);
  }
  object(key: string, pointer: number): Promise<void> {
    return this.words("object", key, [pointer]);
  }
  integer(key: string, value: number): Promise<void> {
    return this.words("integer", key, [value]);
  }
  float(key: string, value: number): Promise<void> {
    return this.words("float", key, [floatBits(value)]);
  }
  double(key: string, value: number): Promise<void> {
    return this.words("double", key, doubleWords(value));
  }
  /** Any value a property list can hold. */
  plain(key: string, value: unknown): Promise<void> {
    return this.object(key, this.host.values.property(value));
  }
  /** Bytes that stand in the object itself. */
  async bytes(key: string, bytes: Uint8Array): Promise<void> {
    await this.host.lend(bytes, (address) =>
      this.host.send(this.coder, "encodeBytes:length:forKey:", [
        address,
        bytes.length,
        this.host.string(key),
      ]),
    );
  }
  /** A value in the object itself, or an object under `objectKey` for a coder without that. */
  async propertyList(key: string, objectKey: string, value: unknown): Promise<void> {
    const { host, coder } = this;
    if (!(await handlesPropertyLists(host, coder, PropertyListCoding.Encode)))
      return this.plain(objectKey, value);
    await host.send(coder, PropertyListCoding.Encode, [
      host.values.property(value),
      host.string(key),
    ]);
  }
  /** What a getter of `self` returns, under a key of its own. */
  async property(self: number, getter: string, kind: PropertyKind, key = getter): Promise<void> {
    await this.words(kind, key, resultWords(await this.host.send(self, getter), kind));
  }
}

/** Reads the fields back. */
export class ObjectReader {
  constructor(
    readonly host: CodingHost,
    private readonly coder: number,
  ) {}
  async has(key: string): Promise<boolean> {
    const found = await this.host.send(this.coder, "containsValueForKey:", [this.host.string(key)]);
    return Boolean(found);
  }
  async words(kind: PropertyKind, key: string): Promise<number[]> {
    const value = await this.host.send(this.coder, DECODERS[kind], [this.host.string(key)]);
    return resultWords(value, kind);
  }
  async object(key: string): Promise<number> {
    return (await this.words("object", key))[0] ?? 0;
  }
  async integer(key: string): Promise<number> {
    return ((await this.words("integer", key))[0] ?? 0) | 0;
  }
  async float(key: string): Promise<number> {
    return floatFromBits((await this.words("float", key))[0] ?? 0);
  }
  async text(key: string): Promise<string> {
    const pointer = await this.object(key);
    return pointer ? this.host.text(pointer) : "";
  }
  async plain(key: string): Promise<unknown> {
    const pointer = await this.object(key);
    return pointer ? this.host.values.plist(pointer) : undefined;
  }
  /** An object of a class; anything else in its place makes the archive unreadable. */
  async required(key: string, className: string): Promise<number> {
    const object = await this.object(key);
    if (!object) throw new ArchiveFormatError(`Archived object has no value for key '${key}'`);
    return this.checked(key, object, className);
  }
  private checked(key: string, object: number, className: string): number {
    if (this.host.isKind(object, className)) return object;
    throw new ArchiveFormatError(`Archived value for key '${key}' is not an ${className}`);
  }
  async requiredInteger(key: string): Promise<number> {
    if (await this.has(key)) return this.integer(key);
    throw new ArchiveFormatError(`Archived object has no value for key '${key}'`);
  }
  async requiredFlag(key: string): Promise<boolean> {
    return (await this.requiredInteger(key)) !== 0;
  }
  async requiredText(key: string): Promise<string> {
    return this.host.text(await this.required(key, "NSString"));
  }
  async data(key: string): Promise<Uint8Array> {
    return this.bytesOf(key, await this.required(key, "NSData"));
  }
  private bytesOf(key: string, data: number): Uint8Array {
    const bytes = this.host.values.plist(this.checked(key, data, "NSData"));
    return bytes instanceof Uint8Array ? bytes : new Uint8Array();
  }
  /** The members of an archived array, all of one class. */
  async members(key: string, className: string): Promise<number[]> {
    const { host } = this,
      array = await this.required(key, "NSArray");
    const count = Number(await host.send(array, "count")),
      members: number[] = [];
    for (let index = 0; index < count; index++) {
      const member = Number(await host.send(array, "objectAtIndex:", [index]));
      members.push(this.checked(key, member, className));
    }
    return members;
  }
  /** Bytes that stand in the object itself. */
  async bytes(key: string, length: number): Promise<Uint8Array> {
    const { host } = this;
    return host.lend(new Uint8Array(COUNT_BYTES), async (count) => {
      const address = Number(
        await host.send(this.coder, "decodeBytesForKey:returnedLength:", [host.string(key), count]),
      );
      const [actual] = new Uint32Array(host.bytes(count, COUNT_BYTES).slice().buffer);
      if (!address || actual !== length)
        throw new ArchiveFormatError(`Archived value for key '${key}' is not ${length} bytes`);
      return host.bytes(address, length).slice();
    });
  }
  /** A string or data in the object itself or under `objectKey`; undefined when it has neither. */
  async propertyList(key: string, objectKey: string): Promise<unknown> {
    const { host, coder } = this;
    const inline =
      (await this.has(key)) && (await handlesPropertyLists(host, coder, PropertyListCoding.Decode));
    if (!inline) return this.plain(objectKey);
    return host.values.plist(
      Number(await host.send(coder, PropertyListCoding.Decode, [host.string(key)])),
    );
  }
  /** Uses a factory's result in place of the object the coder allocated. */
  async replace(self: number, made: HostResult): Promise<number> {
    const object = typeof made === "number" ? made : 0;
    if (object) this.host.retain(object);
    await this.host.release(self);
    return object;
  }
}

export interface ObjectCoding {
  encode(self: number, writer: ObjectWriter): Promise<void>;
  /** Initializes the allocated `self`, or returns a retained object to use instead of it. */
  decode(self: number, reader: ObjectReader): Promise<number>;
}

/** The writing half of NSCoding, for a class whose reading half exists elsewhere. */
export function installObjectEncoding(
  host: CodingHost,
  className: string,
  encode: ObjectCoding["encode"],
): void {
  host.method(className, false, "encodeWithCoder:", (self, args) =>
    encode(self, new ObjectWriter(host, args(Argument.First))),
  );
  host.method(className, true, "supportsSecureCoding", () => 1);
}
/** NSCoding for one class; subclasses inherit it. */
export function installObjectCoding(
  host: CodingHost,
  className: string,
  coding: ObjectCoding,
): void {
  installObjectEncoding(host, className, (self, writer) => coding.encode(self, writer));
  host.method(className, false, "initWithCoder:", (self, args) =>
    coding.decode(self, new ObjectReader(host, args(Argument.First))),
  );
}

/** The properties of a class by kind, each a list of getter names. */
export type PropertyLists = Partial<Readonly<Record<PropertyKind, string>>>;
const KINDS: readonly PropertyKind[] = ["object", "integer", "long", "flag", "float", "double"];
const GETTER_PREFIX = /^is(?=[A-Z])/u;

function setterFor(getter: string): string {
  const name = getter.replace(GETTER_PREFIX, "");
  return `set${name.slice(0, 1).toUpperCase()}${name.slice(1)}:`;
}
/** Coding for a class whose state is what its getters return and its setters take. */
export function propertyCoding(
  lists: PropertyLists,
  initialize: ObjectCoding["decode"] = async (self, { host }) =>
    Number(await host.send(self, "init")),
): ObjectCoding {
  const properties = KINDS.flatMap((kind) =>
    (lists[kind] ?? "")
      .split(/\s+/u)
      .filter(Boolean)
      .map((getter) => ({ kind, getter })),
  );
  return {
    async encode(self, writer) {
      for (const { kind, getter } of properties) await writer.property(self, getter, kind);
    },
    async decode(self, reader) {
      const object = await initialize(self, reader);
      for (const { kind, getter } of properties)
        if (object && (await reader.has(getter)))
          await reader.host.send(object, setterFor(getter), await reader.words(kind, getter));
      return object;
    },
  };
}
