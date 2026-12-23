import type { ClassRegistry } from "./class-registry";
import { ClassField } from "./class-registry";
import type { GuestAccess } from "./guest-access";
import { MISSING_DESTINATION, withoutArguments } from "./guest-access";
import type { GuestArguments, HostResult } from "./host";
import type { ClassRecord, MethodValue, ObjcGuest } from "./runtime-types";
import { returnsStructure } from "./runtime-types";
import { FORWARD_INVOCATION, methodResolution, type MethodResolution } from "./method-resolution";

const HEX = 16;
const NAME_LIMIT = { Class: 96, Selector: 128 } as const;
/** objc_super is the receiver and the class to start the lookup from. */
const SuperField = { Receiver: 0, Class: 4 } as const;
const STRUCTURE_RETURN_REGISTER = 1;
const RESULT_HIGH_REGISTER = 1;
const MESSAGE_ARGUMENTS = 2;
/** objc_msgSend, objc_msgSendSuper and objc_msgSendSuper2 lookups. */
export const DispatchMode = { Normal: "normal", Super: "super", Super2: "super2" } as const;
export type DispatchMode = (typeof DispatchMode)[keyof typeof DispatchMode];
export type ForwardInvocation = (
  self: number,
  selector: number,
  args: GuestArguments,
  output?: number,
) => Promise<HostResult>;
interface LastDispatch {
  cls: ClassRecord | undefined;
  method: string;
}
export interface Messenger {
  readonly initialize: (cls: number) => Promise<void>;
  readonly dispatch: (
    arg: GuestArguments,
    mode?: DispatchMode,
    stret?: boolean,
  ) => HostResult | Promise<HostResult>;
  readonly send: (
    self: number,
    name: string,
    args?: number[],
    optional?: boolean,
  ) => Promise<HostResult>;
  readonly resolution: MethodResolution;
  /** Installed once NSInvocation exists. */
  forwardInvocation: ForwardInvocation | undefined;
  readonly forgetThread: (thread: number) => void;
  readonly lastSelector: (thread: number) => string | undefined;
}
interface Initializer {
  readonly initialize: (cls: number) => Promise<void>;
  /** Whether a message to the class need not wait for its +initialize. */
  readonly started: (cls: number) => boolean;
}
/** Runs +initialize once per class, superclasses first, as objc_msgSend does on first use. */
function classInitializer(
  { callGuest }: ObjcGuest,
  { read }: GuestAccess,
  { classes, lookup, selector }: ClassRegistry,
): Initializer {
  const initializing = new Set<number>(),
    initialized = new Set<number>();
  const started = (cls: number) => !cls || initialized.has(cls) || initializing.has(cls);
  async function initialize(cls: number): Promise<void> {
    if (started(cls)) return;
    const info = classes.get(cls);
    if (!info?.supported) throw new Error(`Unimplemented Objective-C class ${info?.name ?? cls}`);
    initializing.add(cls);
    try {
      await initialize(read(cls + ClassField.Superclass));
      const implementation = lookup(read(cls), "initialize");
      if (typeof implementation === "number")
        await callGuest(implementation, [cls, selector("initialize")]);
      initialized.add(cls);
    } finally {
      initializing.delete(cls);
    }
  }
  return { initialize, started };
}
/** The last selector each guest thread sent, for crash reports. */
function dispatchHistory(threadId: () => number) {
  const lastDispatch = new Map<number, LastDispatch>();
  return {
    remember: (cls: ClassRecord | undefined, method: string): void => {
      const id = threadId();
      let latest = lastDispatch.get(id);
      if (!latest) {
        latest = { cls, method };
        lastDispatch.set(id, latest);
      }
      latest.cls = cls;
      latest.method = method;
    },
    forget: (thread: number) => {
      lastDispatch.delete(thread);
    },
    lastSelector: (thread: number): string | undefined => {
      const latest = lastDispatch.get(thread);
      if (!latest) return undefined;
      const { cls, method } = latest;
      return `${cls?.isMeta ? "+" : "-"}[${(cls?.name || "?").slice(0, NAME_LIMIT.Class)} ${method.slice(0, NAME_LIMIT.Selector)}]`;
    },
  };
}
/** objc_msgSend from the host: guest IMPs run as nested guest calls. */
function sender(
  { callGuest }: ObjcGuest,
  { read }: GuestAccess,
  registry: ClassRegistry,
  initialize: (cls: number) => Promise<void>,
  forward: ForwardInvocation,
  resolution: MethodResolution,
): Messenger["send"] {
  const { lookup, selector } = registry;
  async function send(
    self: number,
    name: string,
    args: number[] = [],
    optional = false,
  ): Promise<HostResult> {
    if (!self) return 0;
    const cls = read(self);
    await initialize(registry.record(cls).owner);
    let implementation = lookup(cls, name);
    const argument = (index: number) => args[index] ?? 0;
    if (!implementation) implementation = await resolution.resolve(cls, name, send);
    if (typeof implementation === "number")
      return callGuest(implementation, [self, selector(name), ...args]);
    if (implementation) {
      if (returnsStructure(implementation))
        return implementation(self, argument, MISSING_DESTINATION);
      return implementation(self, argument);
    }
    if (optional) return 0;
    const target = await resolution.forwardingTarget(cls, self, selector(name), send);
    if (target) return send(target, name, args);
    if (resolution.overridden(cls, FORWARD_INVOCATION))
      return forward(self, selector(name), argument);
    throw new Error(`Unimplemented Objective-C method [${registry.record(cls).name} ${name}]`);
  }
  return send;
}
interface DispatchSteps {
  readonly initializer: Initializer;
  readonly remember: (cls: ClassRecord | undefined, method: string) => void;
  readonly send: Messenger["send"];
  readonly forward: ForwardInvocation;
  readonly resolution: MethodResolution;
}
/** A message's arguments after the receiver and selector; calls through one accessor share the result. */
function messageArguments(first: number): (arg: GuestArguments) => GuestArguments {
  let source: GuestArguments | undefined,
    shifted: GuestArguments = withoutArguments;
  return (arg) => {
    if (arg !== source) {
      source = arg;
      shifted = (index) => arg(index + first);
    }
    return shifted;
  };
}

type Deliver = (
  start: number,
  self: number,
  arg: GuestArguments,
  stret: boolean,
  name: string,
) => HostResult | Promise<HostResult>;
/** Finds a message's method and runs it: a guest IMP as a tail jump, a host method in place. */
function deliverer(
  { classes, lookup }: ClassRegistry,
  { send, forward, resolution }: DispatchSteps,
  dispatch: Messenger["dispatch"],
): Deliver {
  const wordArguments = messageArguments(MESSAGE_ARGUMENTS),
    structureArguments = messageArguments(MESSAGE_ARGUMENTS + 1);
  function invoke(
    implementation: MethodValue,
    self: number,
    arg: GuestArguments,
    stret: boolean,
    name: string,
  ): HostResult | Promise<HostResult> {
    if (typeof implementation === "number") return { jump: implementation };
    if (stret !== returnsStructure(implementation))
      throw new Error(`Unsupported return ABI for ${name}`);
    if (!returnsStructure(implementation)) return implementation(self, wordArguments(arg));
    const written: unknown = implementation(self, structureArguments(arg), arg(0));
    return written instanceof Promise ? written.then(() => arg(0)) : arg(0);
  }
  /** A method no class defines: a resolver, a forwarding target, forwardInvocation:, or a failure. */
  const missing = async (...[start, self, arg, stret, name]: Parameters<Deliver>) => {
    const r = stret ? STRUCTURE_RETURN_REGISTER : 0;
    const implementation = await resolution.resolve(start, name, send);
    if (implementation) return invoke(implementation, self, arg, stret, name);
    const target = await resolution.forwardingTarget(start, self, arg(r + 1), send);
    if (target)
      return dispatch((index) => (index === r ? target : arg(index)), DispatchMode.Normal, stret);
    if (resolution.overridden(start, FORWARD_INVOCATION))
      return forward(
        self,
        arg(r + 1),
        (index) => arg(index + r + MESSAGE_ARGUMENTS),
        stret ? arg(0) : undefined,
      );
    const info = classes.get(start);
    throw new Error(
      `Unimplemented Objective-C method ${info?.isMeta ? "+" : "-"}[${info?.name} ${name}]`,
    );
  };
  return (start, self, arg, stret, name) => {
    const implementation = lookup(start, name);
    return implementation
      ? invoke(implementation, self, arg, stret, name)
      : missing(start, self, arg, stret, name);
  };
}
/**
 * objc_msgSend from guest code. Only a class's first message, a missing method and an
 * asynchronous host method make a promise; a failed message always rejects.
 */
function dispatcher(
  cpu: ObjcGuest["cpu"],
  { read }: GuestAccess,
  registry: ClassRegistry,
  steps: DispatchSteps,
): Messenger["dispatch"] {
  const { initializer, remember } = steps;
  const deliver = deliverer(registry, steps, (...args) => dispatch(...args));
  function dispatch(
    arg: GuestArguments,
    mode: DispatchMode = DispatchMode.Normal,
    stret = false,
  ): HostResult | Promise<HostResult> {
    const r = stret ? STRUCTURE_RETURN_REGISTER : 0;
    let self = arg(r),
      start = 0;
    if (mode !== DispatchMode.Normal) {
      const superInfo = self;
      self = read(superInfo + SuperField.Receiver);
      const current = read(superInfo + SuperField.Class);
      start = mode === DispatchMode.Super2 ? read(current + ClassField.Superclass) : current;
      cpu.setReg(r, self);
    }
    if (!self) {
      if (!stret) cpu.setReg(RESULT_HIGH_REGISTER, 0);
      return stret ? arg(0) : 0;
    }
    if (mode === DispatchMode.Normal) start = read(self);
    const name = registry.selectorName(arg(r + 1));
    const first = registry.classes.get(start);
    remember(first, name);
    if (!first) throw new Error(`Unknown Objective-C receiver class at 0x${start.toString(HEX)}`);
    if (initializer.started(first.owner)) return deliver(start, self, arg, stret, name);
    return initializer.initialize(first.owner).then(() => deliver(start, self, arg, stret, name));
  }
  return (arg, mode, stret) => {
    try {
      return dispatch(arg, mode, stret);
    } catch (error) {
      return Promise.reject(error);
    }
  };
}
export function messenger(
  guest: ObjcGuest,
  memory: GuestAccess,
  registry: ClassRegistry,
  threadId: () => number,
): Messenger {
  const initializer = classInitializer(guest, memory, registry),
    { initialize } = initializer,
    history = dispatchHistory(threadId);
  const forward: ForwardInvocation = (self, name, args, output) => {
    if (!api.forwardInvocation)
      throw new ReferenceError("Cannot access 'forwardInvocation' before initialization");
    return api.forwardInvocation(self, name, args, output);
  };
  const resolution = methodResolution(registry, memory);
  const send = sender(guest, memory, registry, initialize, forward, resolution);
  const dispatch = dispatcher(guest.cpu, memory, registry, {
    initializer,
    remember: history.remember,
    send,
    forward,
    resolution,
  });
  const api: Messenger = {
    initialize,
    dispatch,
    send,
    resolution,
    forwardInvocation: undefined,
    forgetThread: history.forget,
    lastSelector: history.lastSelector,
  };
  return api;
}
