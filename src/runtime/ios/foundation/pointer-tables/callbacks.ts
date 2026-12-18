import type { GuestArguments } from "../../objc/host";

const WORD = 4;
const BOOL_MASK = 0xff;
const POINTER_HASH_SHIFT = 2;
const HEX = 16;
/** NSNotAnIntMapKey and NSNotAPointerMapKey. */
export const NOT_AN_INT_KEY = 0x8000_0000;
export const NOT_A_POINTER_KEY = 0xffff_ffff;
/** Words in NSMapTableKeyCallBacks, NSMapTableValueCallBacks and NSHashTableCallBacks. */
export const KEY_CALLBACK_WORDS = 6;
export const VALUE_CALLBACK_WORDS = 3;
export const HASH_CALLBACK_WORDS = 5;
export const KeySlot = {
  Hash: 0,
  Equal: 1,
  Retain: 2,
  Release: 3,
  Describe: 4,
  Marker: 5,
} as const;
export const ValueSlot = { Retain: 0, Release: 1, Describe: 2 } as const;
/** Callback arguments: the table, then the item, then the item compared with. */
const CallbackArgument = { Item: 1, Other: 2 } as const;

export interface CallbackHost {
  read(address: number): number;
  write(address: number, value: number): void;
  zero(bytes: number): number;
  send(self: number, selector: string, args?: number[]): Promise<unknown>;
  retain(pointer: number): number;
  release(pointer: number): Promise<void>;
  text(pointer: number): string;
  /** An autoreleased NSString. */
  string(value: string): number;
  free(address: number): void;
  callGuest(target: number, args: number[]): Promise<number>;
  hostGate(info: { name: string }, handler: (a: GuestArguments) => unknown): number;
}
type Operation = (item: number, other: number) => unknown;
const Hash = { Pointer: "pointerHash", Integer: "integerHash", Object: "objectHash" } as const;
const Equal = { Pointer: "pointerEqual", Object: "objectEqual", Struct: "structEqual" } as const;
const Describe = {
  Pointer: "pointerDescribe",
  Integer: "integerDescribe",
  Object: "objectDescribe",
} as const;
const RETAIN = "objectRetain";
const RELEASE = "objectRelease";
const FREE = "free";
const STRUCT_HASH = "structHash";
type Name = string | 0;
/** The exported callback structs as the names of the operations in each slot. */
const KEY_TABLES = new Map<string, readonly Name[]>([
  ["_NSIntMapKeyCallBacks", [Hash.Integer, Equal.Pointer, 0, 0, Describe.Integer]],
  ["_NSNonOwnedPointerMapKeyCallBacks", [Hash.Pointer, Equal.Pointer, 0, 0, Describe.Pointer]],
  [
    "_NSNonOwnedPointerOrNullMapKeyCallBacks",
    [Hash.Pointer, Equal.Pointer, 0, 0, Describe.Pointer],
  ],
  ["_NSNonRetainedObjectMapKeyCallBacks", [Hash.Object, Equal.Object, 0, 0, Describe.Object]],
  ["_NSObjectMapKeyCallBacks", [Hash.Object, Equal.Object, RETAIN, RELEASE, Describe.Object]],
  ["_NSOwnedPointerMapKeyCallBacks", [Hash.Pointer, Equal.Pointer, 0, FREE, Describe.Pointer]],
]);
const KEY_MARKERS = new Map<string, number>([
  ["_NSIntMapKeyCallBacks", NOT_AN_INT_KEY],
  ["_NSNonOwnedPointerOrNullMapKeyCallBacks", NOT_A_POINTER_KEY],
]);
const VALUE_TABLES = new Map<string, readonly Name[]>([
  ["_NSIntMapValueCallBacks", [0, 0, Describe.Integer]],
  ["_NSNonOwnedPointerMapValueCallBacks", [0, 0, Describe.Pointer]],
  ["_NSNonRetainedObjectMapValueCallBacks", [0, 0, Describe.Object]],
  ["_NSObjectMapValueCallBacks", [RETAIN, RELEASE, Describe.Object]],
  ["_NSOwnedPointerMapValueCallBacks", [0, FREE, Describe.Pointer]],
]);
const HASH_TABLES = new Map<string, readonly Name[]>([
  ["_NSNonOwnedPointerHashCallBacks", [Hash.Pointer, Equal.Pointer, 0, 0, Describe.Pointer]],
  ["_NSNonRetainedObjectHashCallBacks", [Hash.Object, Equal.Object, 0, 0, Describe.Object]],
  ["_NSObjectHashCallBacks", [Hash.Object, Equal.Object, RETAIN, RELEASE, Describe.Object]],
  [
    "_NSOwnedObjectIdentityHashCallBacks",
    [Hash.Pointer, Equal.Pointer, RETAIN, RELEASE, Describe.Object],
  ],
  ["_NSOwnedPointerHashCallBacks", [Hash.Pointer, Equal.Pointer, 0, FREE, Describe.Pointer]],
  ["_NSPointerToStructHashCallBacks", [STRUCT_HASH, Equal.Struct, 0, FREE, Describe.Pointer]],
]);
export const CALLBACK_SYMBOLS: readonly string[] = [
  ...KEY_TABLES.keys(),
  ...VALUE_TABLES.keys(),
  ...HASH_TABLES.keys(),
];
const word = (value: unknown): number => (typeof value === "number" ? value >>> 0 : value ? 1 : 0);
/** One table's callbacks as host functions; `describe` yields text. */
export interface Callbacks {
  hash(item: number): Promise<number>;
  equal(left: number, right: number): Promise<boolean>;
  retain(item: number): Promise<void>;
  release(item: number): Promise<void>;
  describe(item: number): Promise<string>;
}
/** The standard callback operations, exported as guest-callable functions and run directly. */
export class CallbackRegistry {
  private readonly operations: Record<string, Operation>;
  private readonly gates = new Map<string, number>();
  private readonly known = new Map<number, Operation>();
  private readonly constants = new Map<string, number>();
  constructor(private readonly host: CallbackHost) {
    const description = async (item: number) => {
      const text = await host.send(item, "description");
      return typeof text === "number" ? text : 0;
    };
    this.operations = {
      [Hash.Pointer]: (item) => item >>> POINTER_HASH_SHIFT,
      [Hash.Integer]: (item) => item,
      [Hash.Object]: async (item) => word(await host.send(item, "hash")),
      [STRUCT_HASH]: (item) => host.read(item),
      [Equal.Pointer]: (left, right) => Number(left === right),
      [Equal.Object]: async (left, right) =>
        Number(
          left === right || (word(await host.send(left, "isEqual:", [right])) & BOOL_MASK) !== 0,
        ),
      [Equal.Struct]: (left, right) => Number(host.read(left) === host.read(right)),
      [RETAIN]: (item) => host.retain(item),
      [RELEASE]: (item) => host.release(item),
      [FREE]: (item) => host.free(item),
      [Describe.Pointer]: (item) => host.string(`0x${item.toString(HEX)}`),
      [Describe.Integer]: (item) => host.string(String(item | 0)),
      [Describe.Object]: description,
    };
  }
  /** The address of an exported callbacks struct, or undefined for any other name. */
  resolve(name: string): number | undefined {
    const known = this.constants.get(name);
    if (known !== undefined) return known;
    const slots = KEY_TABLES.get(name) ?? VALUE_TABLES.get(name) ?? HASH_TABLES.get(name);
    if (!slots) return undefined;
    const words = KEY_TABLES.has(name) ? KEY_CALLBACK_WORDS : slots.length;
    const pointer = this.host.zero(WORD * words);
    for (const [index, operation] of slots.entries())
      if (operation) this.host.write(pointer + WORD * index, this.gate(operation));
    if (KEY_TABLES.has(name))
      this.host.write(pointer + WORD * KeySlot.Marker, KEY_MARKERS.get(name) ?? 0);
    this.constants.set(name, pointer);
    return pointer;
  }
  private gate(name: string): number {
    const existing = this.gates.get(name);
    if (existing !== undefined) return existing;
    const operation = this.operations[name];
    if (!operation) throw new Error(`Unknown table callback ${name}`);
    const pointer = this.host.hostGate({ name: `NSTable.${name}` }, (a) =>
      operation(a(CallbackArgument.Item), a(CallbackArgument.Other)),
    );
    this.gates.set(name, pointer);
    this.known.set(pointer, operation);
    return pointer;
  }
  /** Runs a callback slot: a standard operation directly, guest code with the table first. */
  private run(table: number, pointer: number, fallback: Operation): Operation {
    if (!pointer) return fallback;
    return (
      this.known.get(pointer) ??
      ((item, other) => this.host.callGuest(pointer, [table, item, other]))
    );
  }
  /** Callbacks from struct words: hash, equal, retain, release, describe; missing slots are -1. */
  callbacks(table: number, slots: readonly number[]): Callbacks {
    const at = (index: number) => (index < 0 ? 0 : (slots[index] ?? 0));
    const [hashSlot, equalSlot, retainSlot, releaseSlot, describeSlot] =
      slots.length === VALUE_CALLBACK_WORDS
        ? [-1, -1, ValueSlot.Retain, ValueSlot.Release, ValueSlot.Describe]
        : [KeySlot.Hash, KeySlot.Equal, KeySlot.Retain, KeySlot.Release, KeySlot.Describe];
    const ops = this.operations;
    const fallback = (name: string): Operation => ops[name] ?? (() => 0);
    const hash = this.run(table, at(hashSlot), fallback(Hash.Pointer)),
      equal = this.run(table, at(equalSlot), fallback(Equal.Pointer)),
      retain = this.run(table, at(retainSlot), () => 0),
      release = this.run(table, at(releaseSlot), () => 0),
      describe = this.run(table, at(describeSlot), fallback(Describe.Pointer));
    return {
      hash: async (item) => word(await hash(item, 0)),
      equal: async (left, right) => (word(await equal(left, right)) & BOOL_MASK) !== 0,
      retain: async (item) => {
        await retain(item, 0);
      },
      release: async (item) => {
        await release(item, 0);
      },
      describe: async (item) => {
        const text = word(await describe(item, 0));
        return text ? this.host.text(text) : "";
      },
    };
  }
}
