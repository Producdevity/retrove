import type { GuestHeap } from "../ios/libc/guest-imports";
import type { GuestArguments } from "../ios/objc/host";
import type { GuestCall, HostGate } from "../ios/objc/runtime-types";
import { read32, write32, type GuestMemory } from "../memory/guest-memory";
import { EXCEPTION_HEADER, ExceptionStore, type GuestException } from "./exception-store";
import { callSite, Frame } from "./exception-table";
import type { ExceptionMatcher, ExceptionObjc } from "./exception-matcher";
import { GuestLandingPad } from "./landing-pad";
import type { CxxTypeInfo } from "./type-info";

const STANDARD_OBJECT_BYTES = 8;
const WORD_BYTES = 4;
const HEX = 16;
const NON_THROWING = "C++ exception crossed a non-throwing call";
const UNCAUGHT_OBJC = "Uncaught guest Objective-C exception";
const Personality = { Version: 0, Actions: 1, Exception: 4, Context: 5 } as const;
const PERSONALITY_VERSION = 1;
const Action = { Search: 1, Cleanup: 2, HandlerFrame: 4 } as const;
const Reason = { FatalPhase1: 3, HandlerFound: 6, InstallContext: 7, ContinueUnwind: 8 } as const;

export interface UnwindThreads {
  readonly funcs: { readonly _pthread_self: () => number };
  /** The current thread's top SjLj function context. */
  unwindTop: number;
  /** Told that an exception leaves every frame of the current thread up to `stackPointer`. */
  readonly unwound?: (stackPointer: number) => void;
}
export interface SjljUnwind {
  readonly threads: UnwindThreads;
  readonly nested: GuestCall;
  readonly hostGate: HostGate;
  readonly objc: () => ExceptionObjc;
}

/** No handler accepts an exception: the C++ runtime calls std::terminate with it caught. */
export class UncaughtException extends Error {
  constructor(
    message: string,
    readonly header: number,
  ) {
    super(message);
  }
}

/** The two-phase SjLj unwinder and the C++ runtime calls that throw, catch and share exceptions. */
export class SjljRuntime {
  readonly #memory: GuestMemory;
  readonly #unwind: SjljUnwind;
  readonly #types: CxxTypeInfo;
  readonly #matcher: ExceptionMatcher;
  readonly #thread: () => number;
  readonly store: ExceptionStore;
  constructor(
    memory: GuestMemory,
    heap: GuestHeap,
    unwind: SjljUnwind,
    types: CxxTypeInfo,
    matcher: ExceptionMatcher,
  ) {
    this.#memory = memory;
    this.#unwind = unwind;
    this.#types = types;
    this.#matcher = matcher;
    this.#thread = unwind.threads.funcs._pthread_self;
    this.store = new ExceptionStore(memory, heap, this.#thread);
  }
  #read(address: number): number {
    return read32(this.#memory, address);
  }
  #write(address: number, value: number): void {
    write32(this.#memory, address, value);
  }
  throw(object: number, type: number, destroy: number): GuestLandingPad {
    const e = this.store.find(object - EXCEPTION_HEADER);
    e.type = type;
    e.destroy = destroy;
    e.references = 1;
    return this.#initialize(e);
  }
  #initialize(exception: GuestException): GuestLandingPad {
    exception.pads = [];
    this.store.countUncaught(1);
    const seen = new Set<number>();
    for (let frame = this.#unwind.threads.unwindTop; frame; frame = this.#read(frame)) {
      if (seen.has(frame)) throw new Error("Cyclic C++ unwind frames");
      seen.add(frame);
      if (!this.#read(frame + Frame.Personality)) continue;
      const result = callSite(this.#memory, this.#matcher, frame, exception);
      if (result?.terminate) throw new UncaughtException(NON_THROWING, exception.header);
      if (!result || (!result.cleanup && !result.handler)) continue;
      exception.pads.push({ ...result, frame });
      if (result.handler) return this.resume(exception);
    }
    if (exception.objcObject !== undefined)
      throw new Error(`${UNCAUGHT_OBJC} at 0x${exception.objcObject.toString(HEX)}`);
    throw new UncaughtException(
      `Uncaught guest C++ exception of type ${this.#matcher.nameOf(exception.type)}`,
      exception.header,
    );
  }
  resume(exception: GuestException): GuestLandingPad {
    const next = exception.pads.shift();
    if (!next) throw new Error("No handler for guest C++ exception");
    const { frame, pad, selector, value } = next;
    this.#unwind.threads.unwindTop = frame;
    this.#write(frame + Frame.CallSite, pad);
    this.#write(frame + Frame.Exception, exception.header);
    this.#write(frame + Frame.Selector, selector || 0);
    exception.adjusted = value;
    const stackPointer = this.#read(frame + Frame.StackPointer);
    this.#unwind.threads.unwound?.(stackPointer);
    return new GuestLandingPad(
      this.#read(frame + Frame.Resume),
      this.#read(frame + Frame.FramePointer),
      stackPointer,
      this.#thread(),
    );
  }
  beginCatch(header: number): number | undefined {
    const e = this.store.find(header);
    this.store.push(e);
    this.store.countUncaught(-1);
    if (e.handlers < 0) e.handlers = -e.handlers;
    e.handlers++;
    return e.adjusted;
  }
  async endCatch(): Promise<void> {
    const e = this.store.current();
    if (!e) throw new Error("Guest ended a C++ catch outside a handler");
    const rethrown = e.handlers < 0;
    e.handlers += rethrown ? 1 : -1;
    if (e.handlers) return;
    this.store.pop();
    if (rethrown) return;
    if (e.primary) this.store.free(e.header);
    await this.#release(e.primary ?? e);
  }
  async #release(e: GuestException): Promise<void> {
    if (--e.references > 0) return;
    if (e.destroy) await this.#unwind.nested(e.destroy, [e.object]);
    if (e.objcObject !== undefined) await this.#unwind.objc().releaseObject(e.objcObject);
    this.store.free(e.header);
  }
  rethrow(): GuestLandingPad {
    const e = this.store.current();
    if (!e) throw new Error("Guest rethrew outside a C++ catch");
    e.handlers = -e.handlers;
    return this.#initialize(e);
  }
  /** std::current_exception: the caught object, with a reference the exception_ptr owns. */
  capture(): number {
    const e = this.store.current(),
      primary = e?.primary ?? e;
    if (!primary) return 0;
    primary.references++;
    return primary.object;
  }
  retain(object: number): void {
    if (object) this.store.find(object - EXCEPTION_HEADER).references++;
  }
  async release(object: number): Promise<void> {
    if (object) await this.#release(this.store.find(object - EXCEPTION_HEADER));
  }
  /** std::rethrow_exception: throws the shared object again under a header of its own. */
  rethrowShared(object: number): GuestLandingPad {
    return this.#initialize(this.store.dependent(this.store.find(object - EXCEPTION_HEADER)));
  }
  personality(a: GuestArguments): number {
    if (a(Personality.Version) !== PERSONALITY_VERSION) return Reason.FatalPhase1;
    const flags = a(Personality.Actions),
      e = this.store.find(a(Personality.Exception)),
      frame = a(Personality.Context);
    const result = callSite(this.#memory, this.#matcher, frame, e);
    if (result?.terminate) throw new UncaughtException(NON_THROWING, e.header);
    if (!result) return Reason.ContinueUnwind;
    if (flags & Action.Search) return result.handler ? Reason.HandlerFound : Reason.ContinueUnwind;
    if (
      !(flags & Action.Cleanup) ||
      !(result.cleanup || (result.handler && flags & Action.HandlerFrame))
    )
      return Reason.ContinueUnwind;
    this.#write(frame + Frame.CallSite, result.pad);
    this.#write(frame + Frame.Exception, e.header);
    this.#write(frame + Frame.Selector, result.selector || 0);
    return Reason.InstallContext;
  }
  raiseStandard(name: string, message = 0): GuestLandingPad {
    const standard = this.#types.standard.get(name);
    if (!standard) throw new Error(`Unknown standard C++ exception ${name}`);
    const object = this.store.allocate(STANDARD_OBJECT_BYTES);
    this.#write(object, standard.vptr);
    this.#write(object + WORD_BYTES, this.#types.message(message) || standard.text);
    return this.throw(object, standard.type, standard.destroy);
  }
  async throwObjC(object: number, uncaught: () => Promise<void>): Promise<GuestLandingPad> {
    const payload = this.store.allocate(WORD_BYTES);
    this.#write(payload, object);
    const e = this.store.find(payload - EXCEPTION_HEADER);
    e.objcObject = this.#unwind.objc().retainObject(object);
    e.type = this.#types.objcId;
    e.references = 1;
    try {
      return this.#initialize(e);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith(UNCAUGHT_OBJC)) await uncaught();
      throw error;
    }
  }
}
