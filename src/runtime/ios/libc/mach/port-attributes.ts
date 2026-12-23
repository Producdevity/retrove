import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import type { SystemImport } from "../system/types";
import { Disposition, Kern, Right } from "./constants";
import { received } from "./messages";
import type { MachPort, PortSpace } from "./port-space";

const Arg = { Name: 1, Third: 2, Fourth: 3, Fifth: 4 } as const;
const Flavour = { Limits: 1, Status: 2 } as const;
/** Words of mach_port_limits_t and mach_port_status_t. */
const Count = { Limits: 1, Status: 10 } as const;
const MAX_QUEUE_LIMIT = 1024;

const limits = (port: MachPort): number[] => [port.queueLimit];
const status = (port: MachPort): number[] => [
  port.member?.name ?? 0,
  port.sequence,
  0,
  port.queueLimit,
  port.queue.length,
  port.sendOnce,
  Number(port.send > 0),
  0,
  Number(port.noSenders > 0),
  0,
];

/** Receive-right attributes, and the rights a task takes out of its own ports. */
export function attributeImports(
  cpu: GuestMemory,
  own: (body: (a: GuestArguments) => number) => SystemImport,
  ports: PortSpace,
): Record<string, SystemImport> {
  const receiver = (a: GuestArguments): MachPort | number => {
    if (!ports.get(a(Arg.Name))) return Kern.InvalidName;
    return ports.receiver(a(Arg.Name)) ?? Kern.InvalidRight;
  };
  return {
    _mach_port_get_attributes: own((a) => {
      const port = receiver(a);
      if (typeof port === "number") return port;
      const [flavour, info, count] = [a(Arg.Third), a(Arg.Fourth), a(Arg.Fifth)],
        size = { [Flavour.Limits]: Count.Limits, [Flavour.Status]: Count.Status }[flavour];
      if (size === undefined) return Kern.InvalidArgument;
      if (read32(cpu, count) < size) return Kern.Failure;
      (flavour === Flavour.Limits ? limits : status)(port).forEach((word, n) => {
        write32(cpu, info + n * WORD_BYTES, word);
      });
      write32(cpu, count, size);
      return 0;
    }),
    _mach_port_set_attributes: own((a) => {
      const port = receiver(a);
      if (typeof port === "number") return port;
      if (a(Arg.Third) !== Flavour.Limits) return Kern.InvalidArgument;
      if (a(Arg.Fifth) < Count.Limits) return Kern.Failure;
      const limit = read32(cpu, a(Arg.Fourth));
      if (limit > MAX_QUEUE_LIMIT) return Kern.InvalidValue;
      port.queueLimit = limit;
      return 0;
    }),
    _mach_port_extract_right: own((a) => {
      const name = a(Arg.Name),
        disposition = a(Arg.Third);
      if (disposition === Disposition.MoveReceive)
        throw new Error("Guest moved a Mach receive right out of its task");
      const failed = ports.insert(name, disposition);
      if (failed) return failed;
      const right = received(disposition);
      // A moved right leaves the task's own count and comes back under the same name.
      if (right !== Disposition.MoveSendOnce && !ports.references(name, Right.Send))
        return Kern.InvalidRight;
      write32(cpu, a(Arg.Fourth), name);
      write32(cpu, a(Arg.Fifth), right);
      return 0;
    }),
  };
}
