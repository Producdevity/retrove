import { write32, type GuestMemory } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../objc/host";
import type { SystemImport } from "../system/types";
import { Disposition, Kern, Right, TASK_PORT } from "./constants";
import { attributeImports } from "./port-attributes";
import { MachMessages, noSendersMessage } from "./messages";
import { PortSpace, type MachPort } from "./port-space";

const Arg = { Task: 0, Name: 1, Third: 2, Fourth: 3 } as const;
const Notification = { Id: 2, Notify: 4, Disposition: 5, Previous: 6 } as const;
const NOTIFY_NO_SENDERS = 70;
/** MACH_PORT_TYPE bits start at this shift, one for each right. */
const TYPE_SHIFT = 16;

function portType(port: MachPort): number {
  const bit = (right: number, held: boolean): number => (held ? 1 << (right + TYPE_SHIFT) : 0);
  const dead = !port.alive;
  return (
    bit(Right.Send, !dead && port.send > 0) |
    bit(Right.Receive, !dead && !port.isSet) |
    bit(Right.SendOnce, !dead && port.sendOnce > 0) |
    bit(Right.PortSet, port.isSet) |
    bit(Right.DeadName, dead)
  );
}

export interface PortImports {
  readonly ports: PortSpace;
  readonly imports: Record<string, SystemImport>;
}

/** Mach ports and port sets the task allocates, and messages between them. */
export function portImports(cpu: GuestMemory): PortImports {
  const ports = new PortSpace((_port, notify) => {
    const target = ports.receiver(notify);
    if (!target) return;
    target.queue.push(noSendersMessage(notify));
    ports.modify(notify, Right.SendOnce, -1);
  });
  const messages = new MachMessages(cpu, ports);
  /** Checks the task argument every port call starts with. */
  const own =
    (body: (a: GuestArguments) => number): SystemImport =>
    (a) =>
      a(Arg.Task) === TASK_PORT ? body(a) : Kern.SendInvalidDest;
  const setOf = (name: number): MachPort | undefined => {
    const port = ports.get(name);
    return port?.isSet ? port : undefined;
  };
  const allocate = (right: number): number | undefined =>
    right === Right.Receive || right === Right.PortSet
      ? ports.allocate(right === Right.PortSet)
      : undefined;
  return {
    ports,
    imports: {
      _mach_msg: messages.call,
      _mach_msg_send: messages.send,
      _mach_msg_receive: messages.receive,
      _mach_msg_destroy: messages.destroy,
      ...attributeImports(cpu, own, ports),
      _mach_reply_port: () => ports.allocate(false),
      _mach_port_allocate: own((a) => {
        const name = allocate(a(1));
        if (name === undefined) return Kern.InvalidValue;
        write32(cpu, a(Arg.Third), name);
        return 0;
      }),
      _mach_port_insert_right: own((a) => {
        if (!ports.get(a(Arg.Name))) return Kern.InvalidName;
        // The task already knows the port by the name it passes, so no second name can hold it.
        if (a(Arg.Name) !== a(Arg.Third))
          return ports.get(a(Arg.Third)) ? Kern.RightExists : Kern.InvalidCapability;
        return ports.insert(a(Arg.Name), a(Arg.Fourth));
      }),
      _mach_port_destroy: own((a) => ports.destroy(a(Arg.Name))),
      _mach_port_get_refs: own((a) => {
        if (!ports.get(a(Arg.Name))) return Kern.InvalidName;
        const count = ports.references(a(Arg.Name), a(Arg.Third));
        if (count === undefined) return Kern.InvalidValue;
        write32(cpu, a(Arg.Fourth), count);
        return 0;
      }),
      _mach_port_type: own((a) => {
        const port = ports.get(a(Arg.Name));
        if (!port) return Kern.InvalidName;
        write32(cpu, a(Arg.Third), portType(port));
        return 0;
      }),
      ...setImports(own, ports, setOf),
      _mach_port_request_notification: own((a) => {
        const port = ports.get(a(Arg.Name));
        if (!port) return Kern.InvalidName;
        if (a(Notification.Id) !== NOTIFY_NO_SENDERS) return Kern.InvalidValue;
        if (!port.alive || port.isSet) return Kern.InvalidRight;
        const notify = a(Notification.Notify),
          disposition = a(Notification.Disposition);
        if (notify) {
          if (disposition !== Disposition.MakeSendOnce && disposition !== Disposition.MoveSendOnce)
            return Kern.InvalidValue;
          if (ports.insert(notify, disposition)) return Kern.InvalidCapability;
        }
        write32(cpu, a(Notification.Previous), port.noSenders);
        port.noSenders = notify;
        return 0;
      }),
    },
  };
}

function setImports(
  own: (body: (a: GuestArguments) => number) => SystemImport,
  ports: PortSpace,
  setOf: (name: number) => MachPort | undefined,
): Record<string, SystemImport> {
  return {
    _mach_port_move_member: own((a) => {
      const member = ports.get(a(Arg.Name)),
        target = a(Arg.Third);
      if (!member || (target && !ports.get(target))) return Kern.InvalidName;
      if (!ports.receiver(a(Arg.Name)) || (target && !setOf(target))) return Kern.InvalidRight;
      if (!target && !member.member) return Kern.NotInSet;
      member.member = setOf(target);
      return 0;
    }),
    _mach_port_insert_member: own((a) => {
      const member = ports.receiver(a(Arg.Name)),
        target = setOf(a(Arg.Third));
      if (!ports.get(a(Arg.Name)) || !ports.get(a(Arg.Third))) return Kern.InvalidName;
      if (!member || !target) return Kern.InvalidRight;
      if (member.member === target) return Kern.AlreadyInSet;
      member.member = target;
      return 0;
    }),
    _mach_port_extract_member: own((a) => {
      const member = ports.receiver(a(Arg.Name)),
        target = setOf(a(Arg.Third));
      if (!ports.get(a(Arg.Name)) || !ports.get(a(Arg.Third))) return Kern.InvalidName;
      if (!member || !target) return Kern.InvalidRight;
      if (member.member !== target) return Kern.NotInSet;
      member.member = undefined;
      return 0;
    }),
  };
}
