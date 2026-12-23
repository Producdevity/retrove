import { WORD_BYTES } from "../../abi/scalars";
import { Disposition, MessageStatus, Right, TASK_PORT } from "../../libc/mach/constants";
import type { LoopSource } from "../loop-sources";
import { allocatorDenied } from "../core-foundation/allocator";
import { Argument } from "../core-foundation/types";
import type { ExtrasHost, Functions } from "./extras-host";
import { PortContext } from "./port-context";

const CLASS = "CFMachPort";
const { First, Second, Third, Fourth, Fifth } = Argument;
/** mach_msg: receive, leave a message that is too large in the queue, and do not wait. */
const RECEIVE_NOW = 0x106;
const Header = { Size: 4, Bytes: 24 } as const;
/** The trailer that ends every received message. */
const TRAILER_BYTES = 8;

interface Watched {
  readonly port: number;
  /** Whether the port was made with the object and goes with it. */
  readonly owned: boolean;
  readonly callout: number;
  readonly context: PortContext;
  invalidation: number;
  source: number;
  valid: boolean;
}

/** What an idle turn finds, without an array of its own. */
const NONE: readonly never[] = [];

/** CFMachPort, bridged to NSMachPort: run loop callbacks for the messages of a Mach port. */
class MachPorts implements LoopSource {
  readonly #watched = new Map<number, Watched>();
  readonly #class: number;
  constructor(private readonly host: ExtrasHost) {
    const { cf } = host;
    this.#class = cf.hostClass(CLASS, "NSMachPort");
    cf.method(CLASS, false, "isValid", (self) => Number(this.valid(self)));
    cf.method(CLASS, false, "machPort", (self) => this.#watched.get(self)?.port ?? 0);
    cf.method(CLASS, false, "invalidate", (self) => this.invalidate(self));
    cf.method(CLASS, false, "dealloc", async (self) => {
      await this.invalidate(self);
      const watched = this.#watched.get(self);
      this.#watched.delete(self);
      if (watched?.owned) host.system("_mach_port_destroy", [TASK_PORT, watched.port]);
      cf.destroy(self);
    });
  }
  get(self: number): Watched | undefined {
    return this.#watched.get(self);
  }
  /** Whether the object is valid, which it stops being when its port dies. */
  valid(self: number): boolean {
    const watched = this.#watched.get(self);
    return Boolean(watched?.valid) && this.#has(watched?.port ?? 0);
  }
  #has(port: number): boolean {
    const { cf, system } = this.host;
    const output = cf.zero(WORD_BYTES);
    const status = system("_mach_port_get_refs", [TASK_PORT, port, Right.DeadName, output]);
    const dead = cf.read(output);
    cf.heap.free(output);
    return status === 0 && dead === 0;
  }
  /** A new port with a receive and a send right, or 0. */
  allocate(): number {
    const { cf, system } = this.host;
    const output = cf.zero(WORD_BYTES);
    const status = system("_mach_port_allocate", [TASK_PORT, Right.Receive, output]);
    const port = cf.read(output);
    cf.heap.free(output);
    if (status !== 0) return 0;
    system("_mach_port_insert_right", [TASK_PORT, port, port, Disposition.MakeSend]);
    return port;
  }
  /** The valid object of a port, retained, or 0. */
  #known(port: number): number {
    for (const [self, watched] of this.#watched)
      if (watched.valid && watched.port === port) return this.host.cf.retain(self);
    return 0;
  }
  /** The object of a port and whether it was there before. */
  async create(
    port: number,
    owned: boolean,
    callout: number,
    context: number,
  ): Promise<{ self: number; existed: boolean }> {
    const { cf } = this.host;
    const known = this.#known(port);
    if (known) return { self: known, existed: true };
    if (!port || !this.#has(port)) return { self: 0, existed: true };
    const held = await PortContext.copy(cf, context);
    // Another thread can have made the object while the app retained the info.
    const made = this.#known(port);
    if (made) {
      await held.release();
      return { self: made, existed: true };
    }
    const self = cf.alloc(this.#class);
    await cf.send(self, "init");
    const state = { invalidation: 0, source: 0, valid: true };
    this.#watched.set(self, { port, owned, callout, context: held, ...state });
    return { self, existed: false };
  }
  source(self: number): number {
    const watched = this.#watched.get(self);
    if (!watched || !this.valid(self)) return 0;
    watched.source ||= this.host.sources.createHost(() => this.#deliver(self));
    return this.host.cf.retain(watched.source);
  }
  async setInvalidation(self: number, callout: number): Promise<void> {
    const watched = this.#watched.get(self);
    if (!watched) return;
    if (watched.valid) watched.invalidation = callout;
    else if (callout) await this.host.cf.callGuest(callout, [self, watched.context.info]);
  }
  async invalidate(self: number): Promise<void> {
    const watched = this.#watched.get(self),
      { cf, sources } = this.host;
    if (!watched?.valid) return;
    watched.valid = false;
    if (watched.invalidation)
      await cf.callGuest(watched.invalidation, [self, watched.context.info]);
    watched.invalidation = 0;
    if (watched.source) {
      await sources.invalidate(watched.source);
      await cf.release(watched.source);
      watched.source = 0;
    }
    await watched.context.release();
  }

  #receive(port: number, buffer: number, room: number): number | undefined {
    return this.host.system("_mach_msg", [buffer, RECEIVE_NOW, 0, room, port, 0, 0]);
  }
  async #deliver(self: number): Promise<void> {
    const watched = this.#watched.get(self),
      { cf } = this.host;
    if (!watched?.valid) return;
    const header = cf.zero(Header.Bytes);
    const waiting = this.#receive(watched.port, header, Header.Bytes);
    const size = cf.read(header + Header.Size);
    cf.heap.free(header);
    if (waiting !== MessageStatus.ReceiveTooLarge) return;
    const message = cf.zero(size + TRAILER_BYTES);
    cf.retain(self);
    try {
      if (this.#receive(watched.port, message, size + TRAILER_BYTES) === 0 && watched.callout)
        await watched.context.use((info) =>
          cf.callGuest(watched.callout, [self, message, size, info]),
        );
    } finally {
      cf.heap.free(message);
      await cf.release(self);
    }
  }
  #scheduled(loop: number, mode: string): readonly Watched[] {
    if (!this.#watched.size) return NONE;
    return [...this.#watched.values()].filter(
      ({ source }) => source && this.host.sources.contains(loop, source, mode),
    );
  }
  #due({ port }: Watched): boolean {
    return this.#receive(port, 0, 0) === MessageStatus.ReceiveTooLarge;
  }
  pump(loop: number, mode: string): boolean {
    for (const watched of this.#scheduled(loop, mode))
      if (this.#due(watched)) this.host.sources.signal(watched.source);
    return false;
  }
  waiting(loop: number, mode: string): boolean {
    return this.#scheduled(loop, mode).length > 0;
  }
  ready(loop: number, mode: string): boolean {
    return this.#scheduled(loop, mode).some((watched) => this.#due(watched));
  }
  pending(): number {
    return [...this.#watched.values()].filter((watched) => watched.source && this.#due(watched))
      .length;
  }
}

export function machPortFunctions(host: ExtrasHost): {
  readonly functions: Functions;
  readonly loopSource: LoopSource;
} {
  const ports = new MachPorts(host),
    { cf } = host;
  const finish = (output: number, made: { self: number; existed: boolean }): number => {
    if (output) cf.cpu.write(output, Uint8Array.of(Number(made.existed)));
    return made.self;
  };
  return {
    loopSource: ports,
    functions: {
      _CFMachPortCreate: async (a) => {
        const [callout, context, output] = [a(Second), a(Third), a(Fourth)];
        const port = allocatorDenied(cf, a(First)) ? 0 : ports.allocate();
        return finish(output, await ports.create(port, true, callout, context));
      },
      _CFMachPortCreateWithPort: async (a) => {
        const output = a(Fifth);
        const port = allocatorDenied(cf, a(First)) ? 0 : a(Second);
        return finish(output, await ports.create(port, false, a(Third), a(Fourth)));
      },
      _CFMachPortCreateRunLoopSource: (a) =>
        allocatorDenied(cf, a(First)) ? 0 : ports.source(a(Second)),
      _CFMachPortGetContext: (a) => ports.get(a(First))?.context.write(a(Second)),
      _CFMachPortGetInvalidationCallBack: (a) => ports.get(a(First))?.invalidation ?? 0,
      _CFMachPortGetPort: (a) => ports.get(a(First))?.port ?? 0,
      _CFMachPortInvalidate: (a) => ports.invalidate(a(First)),
      _CFMachPortIsValid: (a) => Number(ports.valid(a(First))),
      _CFMachPortSetInvalidationCallBack: (a) => ports.setInvalidation(a(First), a(Second)),
    },
  };
}
