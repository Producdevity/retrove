import { Disposition, FIRST_ALLOCATED_PORT, Kern, PORT_NAME_STEP, Right } from "./constants";

export interface QueuedMessage {
  readonly bytes: Uint8Array;
}
/** The port a queue or a port set answers for. */
export interface MachPort {
  readonly name: number;
  readonly queue: QueuedMessage[];
  /** Whether the task still holds the receive right, or the set itself. */
  alive: boolean;
  readonly isSet: boolean;
  send: number;
  sendOnce: number;
  /** Messages received so far, which numbers the next one. */
  sequence: number;
  member: MachPort | undefined;
  /** The port that hears when the last send right goes, by its send-once right. */
  noSenders: number;
  /** Messages that can wait before senders block. */
  queueLimit: number;
}
const DEFAULT_QUEUE_LIMIT = 5;
type NoSenders = (port: MachPort, notify: number) => void;

/** The Mach port names the task made for itself, with the rights it holds under each. */
export class PortSpace {
  readonly #ports = new Map<number, MachPort>();
  #next = FIRST_ALLOCATED_PORT;
  constructor(private readonly noSenders: NoSenders) {}

  get(name: number): MachPort | undefined {
    return this.#ports.get(name);
  }
  /** A name whose receive right is held, as sending needs. */
  receiver(name: number): MachPort | undefined {
    const port = this.#ports.get(name);
    return port?.alive && !port.isSet ? port : undefined;
  }
  allocate(isSet: boolean): number {
    const name = this.#next;
    this.#next += PORT_NAME_STEP;
    const counts = {
      send: 0,
      sendOnce: 0,
      sequence: 0,
      noSenders: 0,
      queueLimit: DEFAULT_QUEUE_LIMIT,
      member: undefined,
    };
    this.#ports.set(name, { name, isSet, queue: [], alive: true, ...counts });
    return name;
  }
  /** The first queued message a receive on this port or set would take, with its port. */
  waiting(port: MachPort): MachPort | undefined {
    if (!port.isSet) return port.queue.length ? port : undefined;
    for (const member of this.#ports.values())
      if (member.member === port && member.queue.length) return member;
    return undefined;
  }
  /** Adds a right made from, copied from or moved from the one the task already holds. */
  insert(name: number, disposition: number): number {
    const port = this.#ports.get(name);
    if (!port || port.isSet) return Kern.InvalidName;
    switch (disposition) {
      case Disposition.MakeSend:
        if (!port.alive) return Kern.InvalidRight;
        port.send++;
        return 0;
      case Disposition.MakeSendOnce:
        if (!port.alive) return Kern.InvalidRight;
        port.sendOnce++;
        return 0;
      case Disposition.CopySend:
        if (!port.send) return Kern.InvalidRight;
        port.send++;
        return 0;
      case Disposition.MoveSend:
        return port.send ? 0 : Kern.InvalidRight;
      case Disposition.MoveSendOnce:
        return port.sendOnce ? 0 : Kern.InvalidRight;
      case Disposition.MoveReceive:
        return port.alive ? 0 : Kern.InvalidRight;
      default:
        return Kern.InvalidValue;
    }
  }
  references(name: number, right: number): number | undefined {
    const port = this.#ports.get(name);
    if (!port) return undefined;
    switch (right) {
      case Right.Send:
        return port.alive || port.isSet ? port.send : 0;
      case Right.Receive:
        return Number(port.alive && !port.isSet);
      case Right.SendOnce:
        return port.sendOnce;
      case Right.PortSet:
        return Number(port.isSet);
      case Right.DeadName:
        return port.alive ? 0 : port.send + port.sendOnce;
      default:
        return undefined;
    }
  }
  /** Adds `delta` user references to one right; dropping the last one gives the right up. */
  modify(name: number, right: number, delta: number): number {
    const port = this.#ports.get(name),
      held = this.references(name, right);
    if (!port) return Kern.InvalidName;
    if (held === undefined) return Kern.InvalidValue;
    if (!held) return Kern.InvalidRight;
    if (held + delta < 0) return Kern.InvalidValue;
    if (right === Right.Receive || right === Right.PortSet) {
      if (delta > 0) return Kern.InvalidValue;
      if (delta < 0) this.#endReceiving(port);
    } else if (right === Right.SendOnce) {
      if (delta > 0) return Kern.InvalidValue;
      port.sendOnce += delta;
    } else this.#changeSend(port, delta);
    this.#forgetUnused(port);
    return 0;
  }
  deallocate(name: number): number {
    const port = this.#ports.get(name);
    if (!port) return Kern.InvalidName;
    if (port.send) this.#changeSend(port, -1);
    else if (port.sendOnce) port.sendOnce--;
    else return Kern.InvalidRight;
    this.#forgetUnused(port);
    return 0;
  }
  destroy(name: number): number {
    const port = this.#ports.get(name);
    if (!port) return Kern.InvalidName;
    this.#endReceiving(port);
    this.#ports.delete(name);
    return 0;
  }
  #changeSend(port: MachPort, delta: number): void {
    port.send += delta;
    if (port.send || !port.alive || !port.noSenders) return;
    const notify = port.noSenders;
    port.noSenders = 0;
    this.noSenders(port, notify);
  }
  #endReceiving(port: MachPort): void {
    port.alive = false;
    port.queue.length = 0;
    port.member = undefined;
    if (port.isSet)
      for (const member of this.#ports.values())
        if (member.member === port) member.member = undefined;
  }
  #forgetUnused(port: MachPort): void {
    if (!port.alive && !port.send && !port.sendOnce) this.#ports.delete(port.name);
  }
}
