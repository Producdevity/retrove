import type { FoundationContext } from "../foundation/host/types";
import { ExceptionName, GuestRaise } from "../foundation/exceptions";
import type { PredicateObjects } from "../foundation/predicates/objects";
import type { NumericValue } from "../foundation/numbers";
import { isKind, type ObjcCore } from "../objc/core";
import type { FoundationFrameworks } from "../objc/foundation-frameworks";
import type { GuestArguments, HostMethod } from "../objc/host";
import { isLandingPad } from "../objc/key-value-raising";
import { callImplementation, type Implementation } from "../objc/registrars";
import type { ServiceHost } from "../services/host";
import { BOOL_MASK, COCOA_ERROR_DOMAIN, HEX } from "./constants";

export type Scalar = number | bigint;

/** What every part of Core Data shares: messages that unwind on exceptions, and Foundation values. */
export interface CdHost {
  readonly core: ObjcCore;
  readonly ctx: FoundationContext;
  readonly service: ServiceHost;
  readonly predicates: PredicateObjects;
  readonly method: (className: string, meta: boolean, selector: string, body: HostMethod) => void;
  /** Sends a message; an exception the app catches leaves the host code. */
  readonly send: (self: number, selector: string, args?: number[]) => Promise<Scalar>;
  readonly object: (self: number, selector: string, args?: number[]) => Promise<number>;
  /** Sends a message whose receiver need not respond. */
  readonly optional: (self: number, selector: string, args?: number[]) => Promise<Scalar>;
  readonly truth: (self: number, selector: string, args?: number[]) => Promise<boolean>;
  readonly responds: (self: number, selector: string) => boolean;
  /** Runs the implementation of `className` on `self`, as a call to super does. */
  readonly inherited: (
    className: string,
    selector: string,
    self: number,
    args: readonly number[],
  ) => Promise<Scalar>;
  readonly read: (address: number) => number;
  readonly write: (address: number, value: number) => void;
  readonly text: (string: number) => string;
  /** The text of a string that may be nil. */
  readonly textOrNil: (string: number) => string | undefined;
  readonly string: (text: string) => number;
  readonly stringOrNil: (text: string | undefined) => number;
  readonly number: (value: NumericValue) => number;
  readonly items: (collection: number) => number[];
  readonly entries: (dictionary: number) => [number, number][];
  /** Autoreleased collections. */
  readonly array: (values: readonly number[]) => number;
  readonly mutableArray: (values: readonly number[]) => number;
  readonly set: (values: readonly number[]) => number;
  readonly dictionary: (pairs: Iterable<readonly [string, number]>) => number;
  readonly mutableDictionary: (pairs: Iterable<readonly [number, number]>) => number;
  /** An autoreleased Foundation object for a property-list value. */
  readonly property: (value: unknown) => number;
  readonly data: (bytes: Uint8Array) => number;
  readonly bytes: (data: number) => Uint8Array;
  readonly alloc: (className: string) => number;
  readonly make: (className: string) => number;
  readonly retain: (object: number) => number;
  readonly release: (object: number) => Promise<void>;
  readonly autorelease: (object: number) => number;
  readonly isKind: (object: number, className: string) => boolean;
  readonly classNamed: (name: string) => number;
  readonly className: (cls: number) => string;
  readonly classOf: (object: number) => number;
  readonly lookup: (cls: number, selector: string) => Implementation;
  /** An autoreleased NSError. */
  readonly error: (
    code: number,
    info?: Iterable<readonly [string, number]>,
    domain?: string,
  ) => Promise<number>;
  /** Stores an error for a caller that wants one. */
  readonly report: (address: number, error: number) => void;
  readonly post: (name: string, object: number, info?: number) => Promise<void>;
  readonly share: (collection: number, list: number[]) => void;
}

export const flag = (args: GuestArguments, index: number): boolean =>
  Boolean(args(index) & BOOL_MASK);
export const invalid = (reason: string): GuestRaise =>
  new GuestRaise(ExceptionName.InvalidArgument, reason);
export const inconsistent = (reason: string): GuestRaise =>
  new GuestRaise(ExceptionName.InternalInconsistency, reason);
export const address = (pointer: number): string => `0x${pointer.toString(HEX)}`;

function messages(core: ObjcCore) {
  const { messenger, registry, memory } = core;
  const passed = (result: unknown): Scalar => {
    if (isLandingPad(result)) throw result;
    return typeof result === "number" || typeof result === "bigint" ? result : 0;
  };
  const send = async (self: number, selector: string, args: number[] = []) =>
    passed(await messenger.send(self, selector, args));
  const object = async (self: number, selector: string, args?: number[]) =>
    Number(await send(self, selector, args));
  return {
    send,
    object,
    optional: async (self: number, selector: string, args: number[] = []) =>
      passed(await messenger.send(self, selector, args, true)),
    truth: async (self: number, selector: string, args?: number[]) =>
      (Number(await send(self, selector, args)) & BOOL_MASK) !== 0,
    responds: (self: number, selector: string) =>
      Boolean(registry.lookup(memory.read(self), selector)),
    inherited: async (
      className: string,
      selector: string,
      self: number,
      args: readonly number[],
    ) => {
      const implementation = registry.lookup(registry.names.get(className) ?? 0, selector);
      return passed(await callImplementation(implementation, self, (index) => args[index] ?? 0));
    },
  };
}

function collections(ctx: FoundationContext) {
  const { h } = ctx;
  const make = (className: string) => ctx.autorelease(ctx.alloc(h.classPointer(className)));
  return {
    make,
    array: (values: readonly number[]) => ctx.autorelease(ctx.array([...values])),
    mutableArray: (values: readonly number[]) => ctx.autorelease(ctx.array([...values], true)),
    set: (values: readonly number[]) => {
      const set = make("NSSet");
      ctx.items(set).push(...values.map(ctx.retain));
      return set;
    },
    dictionary: (pairs: Iterable<readonly [string, number]>) =>
      ctx.autorelease(
        h.dictionary(
          h.classPointer("NSDictionary"),
          [...pairs].map(([key, value]) => [ctx.string(key), value] as const),
        ),
      ),
    mutableDictionary: (pairs: Iterable<readonly [number, number]>) =>
      ctx.autorelease(h.dictionary(h.classPointer("NSMutableDictionary"), pairs)),
  };
}

export function coreDataHost(
  core: ObjcCore,
  service: ServiceHost,
  frameworks: FoundationFrameworks,
): CdHost {
  const { registry, memory, ownership, strings } = core;
  const { context: ctx, predicates } = frameworks.foundation;
  const messaging = messages(core),
    made = collections(ctx);
  return {
    ...{ core, ctx, service, predicates },
    ...messaging,
    ...made,
    method: (className, meta, selector, body) => registry.method(className, meta, selector, body),
    read: memory.read,
    write: memory.write,
    text: strings.text,
    textOrNil: (string) => (string ? strings.text(string) : undefined),
    string: strings.string,
    stringOrNil: (text) => (text === undefined ? 0 : strings.string(text)),
    number: ctx.h.number,
    items: ctx.items,
    entries: ctx.h.entries,
    property: (value) => ctx.h.property(value),
    data: (bytes) => ownership.autorelease(core.data.archivedData(bytes)),
    bytes: core.data.contents,
    alloc: (className) => ownership.alloc(ctx.h.classPointer(className)),
    retain: ownership.retain,
    release: ownership.releaseFromHost,
    autorelease: ownership.autorelease,
    isKind: (object, className) => isKind(core, object, className),
    classNamed: (name) => service.classNamed(name),
    className: (cls) => registry.record(cls).name,
    classOf: (object) => memory.read(object),
    lookup: registry.lookup,
    error: (code, info = [], domain = COCOA_ERROR_DOMAIN) =>
      messaging.object(service.classNamed("NSError"), "errorWithDomain:code:userInfo:", [
        strings.string(domain),
        code,
        made.dictionary(info),
      ]),
    report: (address, error) => {
      if (address) memory.write(address, error);
    },
    post: async (name, object, info = 0) => {
      const center = await messaging.object(
        service.classNamed("NSNotificationCenter"),
        "defaultCenter",
      );
      await messaging.send(center, "postNotificationName:object:userInfo:", [
        strings.string(name),
        object,
        info,
      ]);
    },
    share: frameworks.input.shareItems,
  };
}

/** Host state kept per object of one class. */
export class Table<State> {
  readonly #states = new Map<number, State>();
  constructor(private readonly className: string) {}
  of(self: number): State {
    const state = this.#states.get(self);
    if (state === undefined) throw invalid(`${this.className} ${address(self)} is not initialized`);
    return state;
  }
  find(self: number): State | undefined {
    return this.#states.get(self);
  }
  set(self: number, state: State): State {
    this.#states.set(self, state);
    return state;
  }
  delete(self: number): void {
    this.#states.delete(self);
  }
}
