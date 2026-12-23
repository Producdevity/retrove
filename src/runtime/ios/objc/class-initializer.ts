import type { ClassRegistry } from "./class-registry";
import { ClassField } from "./class-registry";
import type { GuestAccess } from "./guest-access";
import type { GuestArguments } from "./host";
import type { HostGate, ObjcGuest } from "./runtime-types";
import { requiredGate } from "./runtime-types";

export interface Initializer {
  readonly initialize: (cls: number) => Promise<void>;
  /** Whether a message of this thread to the class need not wait for its +initialize. */
  readonly started: (cls: number) => boolean;
}
/**
 * Runs +initialize once per class, superclasses first, as objc_msgSend does on first use. Until it
 * has returned, only the thread that runs it can send to the class; all others wait.
 */
export function classInitializer(
  { callGuest }: ObjcGuest,
  { read }: GuestAccess,
  { classes, lookup, selector }: ClassRegistry,
  threadId: () => number,
  hostGate: HostGate | undefined,
): Initializer {
  /** The thread that initializes each class. */
  const initializing = new Map<number, number>(),
    initialized = new Set<number>();
  const started = (cls: number) =>
    !cls || initialized.has(cls) || initializing.get(cls) === threadId();
  /** Classes that a superclass's +initialize used, and that are ready only when it has returned. */
  const early = new Map<number, number[]>();
  function finish(cls: number, returned: boolean): void {
    const subclasses = early.get(cls) ?? [];
    early.delete(cls);
    initializing.delete(cls);
    if (returned) initialized.add(cls);
    for (const subclass of subclasses) finish(subclass, true);
  }
  const waitFor = (args: GuestArguments) => {
    const cls = args(0);
    return { wait: () => (initializing.has(cls) ? undefined : 0) };
  };
  async function initialize(cls: number): Promise<void> {
    if (started(cls)) return;
    const info = classes.get(cls);
    if (!info?.supported) throw new Error(`Unimplemented Objective-C class ${info?.name ?? cls}`);
    if (initializing.has(cls)) {
      // The host cannot wait itself, but guest code it calls can.
      const gate = requiredGate(hostGate)(
        { library: "objc", name: "wait for +initialize" },
        waitFor,
      );
      await callGuest(gate, [cls]);
      // The +initialize may have failed.
      return initialize(cls);
    }
    const superclass = read(cls + ClassField.Superclass);
    let returned = false;
    initializing.set(cls, threadId());
    try {
      await initialize(superclass);
      const implementation = lookup(read(cls), "initialize");
      if (typeof implementation === "number")
        await callGuest(implementation, [cls, selector("initialize")]);
      returned = true;
    } finally {
      if (returned && initializing.has(superclass))
        early.set(superclass, [...(early.get(superclass) ?? []), cls]);
      else finish(cls, returned);
    }
  }
  return { initialize, started };
}
