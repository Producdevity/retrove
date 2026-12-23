import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import type { SystemImport } from "../system/types";
import { Disposition, Kern, TASK_PORT } from "./constants";
import type { PortSpace } from "./port-space";

/** EXC_BAD_ACCESS to EXC_GUARD, the exception types iOS 7 has. */
const FIRST_TYPE = 1;
const LAST_TYPE = 12;
const VALID_MASK = (1 << (LAST_TYPE + 1)) - (1 << FIRST_TYPE);
/** EXCEPTION_DEFAULT to EXCEPTION_STATE_IDENTITY, with or without 64-bit codes. */
const LAST_BEHAVIOUR = 3;
const MACH_EXCEPTION_CODES = 0x8000_0000;

interface Handler {
  readonly port: number;
  readonly behaviour: number;
  readonly flavour: number;
}
const NONE: Handler = { port: 0, behaviour: 0, flavour: 0 };
/** Where the outputs of a get start among the arguments: masks, count, ports, behaviours, flavours. */
const Output = { Masks: 0, Count: 1, Ports: 2, Behaviours: 3, Flavours: 4 } as const;
const New = { Mask: 1, Port: 2, Behaviour: 3, Flavour: 4 } as const;
const GET_OUTPUTS = 2;
const SWAP_OUTPUTS = 5;

/** The exception handlers one task or thread has set, by exception type. */
class HandlerTable {
  readonly #handlers = new Map<number, Handler>();
  constructor(
    private readonly cpu: GuestMemory,
    private readonly ports: PortSpace,
  ) {}
  set(a: GuestArguments): number {
    const status = this.#check(a);
    if (status) return status;
    const handler = { port: a(New.Port), behaviour: a(New.Behaviour), flavour: a(New.Flavour) };
    for (const type of this.#types(a(New.Mask))) {
      if (handler.port) this.ports.insert(handler.port, Disposition.CopySend);
      const previous = this.#handlers.get(type);
      if (previous?.port) this.ports.deallocate(previous.port);
      this.#handlers.set(type, handler);
    }
    return 0;
  }
  /** Groups the types of the mask that share a handler, as many groups as the caller has room for. */
  get(a: GuestArguments, first: number): number {
    if (a(New.Mask) & ~VALID_MASK) return Kern.InvalidArgument;
    const groups: { mask: number; readonly handler: Handler }[] = [];
    const room = read32(this.cpu, a(first + Output.Count));
    for (const type of this.#types(a(New.Mask))) {
      const handler = this.#handlers.get(type) ?? NONE;
      const same = groups.find(
        ({ handler: other }) =>
          other.port === handler.port &&
          other.behaviour === handler.behaviour &&
          other.flavour === handler.flavour,
      );
      if (same) same.mask |= 1 << type;
      else if (groups.length < room) groups.push({ mask: 1 << type, handler });
      else break;
    }
    groups.forEach(({ mask, handler }, index) => {
      const store = (output: number, value: number): void =>
        write32(this.cpu, a(first + output) + index * WORD_BYTES, value);
      if (handler.port) this.ports.insert(handler.port, Disposition.CopySend);
      store(Output.Masks, mask);
      store(Output.Ports, handler.port);
      store(Output.Behaviours, handler.behaviour);
      store(Output.Flavours, handler.flavour);
    });
    write32(this.cpu, a(first + Output.Count), groups.length);
    return 0;
  }
  swap(a: GuestArguments): number {
    return this.#check(a) || this.get(a, SWAP_OUTPUTS) || this.set(a);
  }
  #check(a: GuestArguments): number {
    if (a(New.Mask) & ~VALID_MASK) return Kern.InvalidArgument;
    const port = a(New.Port);
    if (!port) return 0;
    const behaviour = (a(New.Behaviour) & ~MACH_EXCEPTION_CODES) >>> 0;
    if (!behaviour || behaviour > LAST_BEHAVIOUR) return Kern.InvalidArgument;
    return this.ports.get(port)?.send ? 0 : Kern.InvalidArgument;
  }
  #types(mask: number): number[] {
    return Array.from({ length: LAST_TYPE }, (_, index) => index + FIRST_TYPE).filter(
      (type) => mask & (1 << type),
    );
  }
}

/**
 * Exception ports of the task and its threads. The runtime itself reports a guest fault, so a
 * registered port hears of none.
 */
export function exceptionPortImports(
  cpu: GuestMemory,
  ports: PortSpace,
  threadOf: (port: number) => number | undefined,
): Record<string, SystemImport> {
  const task = new HandlerTable(cpu, ports);
  const threads = new Map<number, HandlerTable>();
  const taskCall =
    (call: (table: HandlerTable, a: GuestArguments) => number): SystemImport =>
    (a) =>
      a(0) === TASK_PORT ? call(task, a) : Kern.InvalidArgument;
  const threadCall =
    (call: (table: HandlerTable, a: GuestArguments) => number): SystemImport =>
    (a) => {
      const thread = threadOf(a(0));
      if (thread === undefined) return Kern.InvalidArgument;
      const table = threads.get(thread) ?? new HandlerTable(cpu, ports);
      threads.set(thread, table);
      return call(table, a);
    };
  const get = (table: HandlerTable, a: GuestArguments): number => table.get(a, GET_OUTPUTS);
  const set = (table: HandlerTable, a: GuestArguments): number => table.set(a);
  const swap = (table: HandlerTable, a: GuestArguments): number => table.swap(a);
  return {
    _task_get_exception_ports: taskCall(get),
    _task_set_exception_ports: taskCall(set),
    _task_swap_exception_ports: taskCall(swap),
    _thread_get_exception_ports: threadCall(get),
    _thread_set_exception_ports: threadCall(set),
    _thread_swap_exception_ports: threadCall(swap),
  };
}
