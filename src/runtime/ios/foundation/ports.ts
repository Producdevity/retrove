import { doubleFromBigInt } from "../abi/scalars";
import { Argument, type FoundationHost, type HostResult } from "../objc/host";
export const RunLoopMode = {
  Default: "kCFRunLoopDefaultMode",
  Common: "kCFRunLoopCommonModes",
} as const;
const PORT_CLASS = "NSPort";
const MACH_PORT_CLASS = "NSMachPort";
const RUN_LOOP_CLASS = "NSRunLoop";
const MILLISECONDS_PER_SECOND = 1000;
export interface PortHost extends FoundationHost {
  /** Whether something other than a port has work for the loop now, or asked it to stop. */
  hasPendingSource(loop: number, mode: string): boolean;
  /** Whether something other than a port keeps the loop alive in this mode. */
  hasRunLoopSource(loop: number, mode: string): boolean;
  /** Delivers what is ready; `resumed` when the loop has waited since the run began. */
  pollSources(loop: number, mode: string, resumed: boolean): Promise<boolean>;
  /** Whether CFRunLoopStop was called since the last run that ended for it. */
  takeStop(loop: number): boolean;
  /** The mode another way of running the loop has it in. */
  runningMode(loop: number): string | undefined;
  send(self: number, name: string, args?: number[]): Promise<HostResult>;
  waitMethod(
    className: string,
    name: string,
    implementation: (self: number, args: (index: number) => number) => Promise<HostResult>,
  ): void;
}
/** The Date.now() time an NSDate stands for; nil has passed. */
export async function runDeadline(send: PortHost["send"], date: number): Promise<number> {
  const value = date ? await send(date, "timeIntervalSince1970") : 0;
  return typeof value === "bigint" ? doubleFromBigInt(value) * MILLISECONDS_PER_SECOND : 0;
}
interface Registration {
  readonly port: number;
  readonly mode: string;
}
export class PortRunLoops {
  private readonly ports = new Set<number>();
  private readonly registrations = new Map<number, Registration[]>();
  private readonly modes = new Map<number, string>();
  /** The mode each parked run is to go on in. */
  private readonly waiting = new Map<number, string>();
  constructor(private readonly host: PortHost) {}
  initialize(self: number): number {
    this.ports.add(self);
    return self;
  }
  valid(self: number): boolean {
    return this.ports.has(self);
  }
  add(loop: number, port: number, mode: number): void {
    if (!this.valid(port)) throw new Error("Cannot add an invalid port to a run loop.");
    const name = this.host.text(mode),
      entries = this.registrations.get(loop) ?? [];
    if (!entries.some((entry) => entry.port === port && entry.mode === name))
      entries.push({ port: this.host.retain(port), mode: name });
    this.registrations.set(loop, entries);
  }
  async remove(loop: number, port: number, mode: number): Promise<void> {
    const name = this.host.text(mode),
      entries = this.registrations.get(loop) ?? [];
    this.registrations.set(
      loop,
      entries.filter((entry) => entry.port !== port || entry.mode !== name),
    );
    for (const entry of entries)
      if (entry.port === port && entry.mode === name) await this.host.release(port);
  }
  async invalidate(port: number): Promise<void> {
    this.ports.delete(port);
    for (const [loop, entries] of this.registrations) {
      this.registrations.set(
        loop,
        entries.filter((entry) => entry.port !== port),
      );
      for (const entry of entries) if (entry.port === port) await this.host.release(port);
    }
  }
  hasPort(loop: number, mode: string): boolean {
    return (
      this.registrations
        .get(loop)
        ?.some((entry) => entry.mode === mode && this.valid(entry.port)) ?? false
    );
  }
  private hasSource(loop: number, mode: string): boolean {
    return this.hasPort(loop, mode) || this.host.hasRunLoopSource(loop, mode);
  }
  /** Handles one source, or waits for the date or a stop; timers fire without ending the run. */
  async run(
    loop: number,
    mode: number,
    date: number,
  ): Promise<number | { again: true; wait(): number | undefined }> {
    const name = this.host.text(mode),
      resumed = this.waiting.get(loop) === name;
    if (resumed) {
      this.waiting.delete(loop);
      this.modes.delete(loop);
    }
    const previous = this.modes.get(loop),
      entered = resumed || this.hasSource(loop, name);
    let handled = false;
    this.modes.set(loop, name);
    try {
      handled = await this.host.pollSources(loop, name, resumed);
    } finally {
      if (previous === undefined) this.modes.delete(loop);
      else this.modes.set(loop, previous);
    }
    const stopped = this.host.takeStop(loop);
    if (handled) return 1;
    if (stopped || !this.hasSource(loop, name)) return Number(entered);
    const deadline = await runDeadline((...message) => this.host.send(...message), date);
    if (Date.now() >= deadline) return 1;
    this.modes.set(loop, name);
    this.waiting.set(loop, name);
    const idle = () =>
      Date.now() < deadline &&
      this.hasSource(loop, name) &&
      !this.host.hasPendingSource(loop, name);
    return { again: true, wait: () => (idle() ? undefined : loop) };
  }
  destroy(self: number): void {
    this.ports.delete(self);
    this.host.destroy(self);
  }
  currentMode(loop: number): number {
    const mode = this.modes.get(loop) ?? this.host.runningMode(loop);
    return mode === undefined ? 0 : this.host.string(mode);
  }
}
export function installPorts(host: PortHost): PortRunLoops {
  const ports = new PortRunLoops(host);
  host.hostClass(PORT_CLASS, "NSObject");
  const mach = host.hostClass(MACH_PORT_CLASS, PORT_CLASS);
  host.method(PORT_CLASS, true, "port", () => host.autorelease(ports.initialize(host.alloc(mach))));
  host.method(PORT_CLASS, false, "init", (self) => ports.initialize(self));
  host.method(PORT_CLASS, false, "isValid", (self) => Number(ports.valid(self)));
  host.method(PORT_CLASS, false, "invalidate", (self) => ports.invalidate(self));
  host.method(PORT_CLASS, false, "dealloc", (self) => {
    ports.destroy(self);
  });
  host.method(RUN_LOOP_CLASS, false, "addPort:forMode:", (self, args) =>
    ports.add(self, args(Argument.First), args(Argument.Second)),
  );
  host.method(RUN_LOOP_CLASS, false, "removePort:forMode:", (self, args) =>
    ports.remove(self, args(Argument.First), args(Argument.Second)),
  );
  host.method(RUN_LOOP_CLASS, false, "currentMode", (self) => ports.currentMode(self));
  host.waitMethod(RUN_LOOP_CLASS, "runMode:beforeDate:", (self, args) =>
    ports.run(self, args(Argument.First), args(Argument.Second)),
  );
  return ports;
}
