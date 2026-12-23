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
  /** Whether something registered in these modes takes part in a run of the loop in `mode`. */
  covers(loop: number, registered: ReadonlySet<string>, mode: string): boolean;
}
/** The Date.now() time an NSDate stands for; nil has passed. */
export async function runDeadline(
  send: (self: number, name: string) => Promise<HostResult>,
  date: number,
): Promise<number> {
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
        ?.some(
          (entry) => this.valid(entry.port) && this.host.covers(loop, new Set([entry.mode]), mode),
        ) ?? false
    );
  }
  /** Lets go of the ports on the run loop of a thread that has ended. */
  async forget(loop: number): Promise<void> {
    const entries = this.registrations.get(loop) ?? [];
    this.registrations.delete(loop);
    for (const { port } of entries) await this.host.release(port);
  }
  destroy(self: number): void {
    this.ports.delete(self);
    this.host.destroy(self);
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
  return ports;
}
