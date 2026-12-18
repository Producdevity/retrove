import { Argument, CallbackSlot, classPointer, type CoreFoundationHost, type Pair } from "./types";
import { allocatorDenied } from "./allocator";

const WORD = Uint32Array.BYTES_PER_ELEMENT;
const CAPTURED_CALLBACKS = 4;

/** How a collection keeps, drops and compares the pointers it holds. */
export interface Behaviour {
  retain(value: number): Promise<number>;
  release(value: number): Promise<void>;
  equal(left: number, right: number): Promise<boolean>;
}
interface StateBase {
  readonly keys: number[];
  readonly values: number[];
}
export interface ListState extends StateBase {
  readonly kind: "array" | "set";
  readonly list: number[];
}
export interface DictionaryState extends StateBase {
  readonly kind: "dictionary";
  readonly list: Pair[];
}
export type CollectionState = ListState | DictionaryState;

export function at(list: readonly number[], index: number): number {
  const value = list[index];
  if (index < 0 || value === undefined) throw new Error("CFArray index outside collection");
  return value;
}

/** CFArray, CFSet and CFDictionary instances whose elements are raw pointers or use guest callbacks. */
export class Collections {
  private readonly states = new Map<number, CollectionState>();
  constructor(private readonly host: CoreFoundationHost) {}

  /** Reads the retain, release, description and equal callbacks that follow a callbacks version. */
  capture(pointer: number): number[] {
    return pointer
      ? Array.from({ length: CAPTURED_CALLBACKS }, (_, i) =>
          this.host.read(pointer + (i + 1) * WORD),
        )
      : [];
  }
  /** Behaviour of Foundation collections, which retain and compare with isEqual:. */
  foundation(): Behaviour {
    const { host } = this;
    return {
      retain: async (value) => host.retain(value),
      release: (value) => host.release(value),
      equal: async (left, right) =>
        left === right ||
        Boolean(
          await (host.equal ? host.equal(left, right) : host.send(left, "isEqual:", [right])),
        ),
    };
  }
  behaviour(callbacks: readonly number[]): Behaviour {
    const { host } = this;
    const retain = callbacks[CallbackSlot.Retain],
      release = callbacks[CallbackSlot.Release],
      equal = callbacks[CallbackSlot.Equal];
    return {
      retain: async (value) => (retain ? host.callGuest(retain, [0, value]) : value),
      release: async (value) => {
        if (release) await host.callGuest(release, [0, value]);
      },
      equal: async (left, right) =>
        left === right || (equal ? Boolean(await host.callGuest(equal, [left, right])) : false),
    };
  }
  state(pointer: number): CollectionState | undefined {
    return this.states.get(pointer);
  }
  listState(pointer: number): ListState | undefined {
    const value = this.states.get(pointer);
    return value?.kind === "dictionary" ? undefined : value;
  }
  dictionaryState(pointer: number): DictionaryState | undefined {
    const value = this.states.get(pointer);
    return value?.kind === "dictionary" ? value : undefined;
  }
  count(pointer: number): number {
    const value = this.states.get(pointer);
    if (!value) throw new Error("Invalid CF collection");
    return value.list.length;
  }
  array(pointer: number): readonly number[] {
    return this.listState(pointer)?.list ?? this.host.items(pointer);
  }
  entries(pointer: number): Pair[] | undefined {
    return this.dictionaryState(pointer)?.list;
  }

  /** Registers a new collection of `className` with the captured key and value callbacks. */
  register(
    className: string,
    state: { kind: CollectionState["kind"]; keys: number[]; values: number[] },
  ): number {
    const pointer = this.host.alloc(classPointer(this.host, className));
    const { keys, values } = state;
    this.states.set(
      pointer,
      state.kind === "dictionary"
        ? { kind: "dictionary", keys, values, list: [] }
        : { kind: state.kind, keys, values, list: [] },
    );
    return pointer;
  }
  /** Creates an empty collection from the arguments of a CF*CreateMutable function. */
  create(className: string, a: (index: number) => number, dictionary: boolean): number {
    if (allocatorDenied(this.host, a(0))) return 0;
    const keys = this.capture(a(Argument.Third));
    return this.register(className, {
      kind: dictionary ? "dictionary" : "array",
      keys,
      values: dictionary ? this.capture(a(Argument.Fourth)) : [],
    });
  }
  async dealloc(pointer: number): Promise<void> {
    const collection = this.states.get(pointer);
    this.states.delete(pointer);
    if (collection) {
      const keys = this.behaviour(collection.keys),
        values = this.behaviour(collection.values);
      for (const item of collection.list) {
        if (Array.isArray(item)) {
          await keys.release(item[0]);
          await values.release(item[1]);
        } else await keys.release(item);
      }
    }
    this.host.destroy(pointer);
  }
}
