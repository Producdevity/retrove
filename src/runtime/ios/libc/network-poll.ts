import type { GuestMemory } from "../../memory/guest-memory";
import { asWait } from "../threads/thread-types";
import { endingBy } from "../threads/timed-wait";
import { Errno } from "./bsd-errno";
import type { HostWait } from "./guest-imports";
import type { LoopbackNetwork } from "./loopback-network";
import { descriptorReady } from "./network-select";

/** struct pollfd: descriptor, then the requested and returned event halfwords. */
const PollFd = { Bytes: 8, Events: 4, Returned: 6 } as const;
const Poll = { Descriptors: 0, Count: 1, Timeout: 2 } as const;
const Event = { Readable: 0x41, Writable: 0x4, Invalid: 0x20 } as const;
const DESCRIPTOR_LIMIT = 10240;

function returnedEvents(network: LoopbackNetwork, fd: number, events: number): number {
  if (fd < 0) return 0;
  if (!network.table.exists(fd)) return Event.Invalid;
  const readable = events & Event.Readable && descriptorReady(network, "read", fd),
    writable = events & Event.Writable && descriptorReady(network, "write", fd);
  return (readable ? events & Event.Readable : 0) | (writable ? events & Event.Writable : 0);
}

/** poll(2) over files, pipes and the loopback sockets. */
export function pollDescriptors(
  cpu: GuestMemory,
  network: LoopbackNetwork,
  a: (index: number) => number,
): number | HostWait {
  const base = a(Poll.Descriptors),
    count = a(Poll.Count),
    timeout = a(Poll.Timeout) | 0;
  if (count > DESCRIPTOR_LIMIT) return network.fail(Errno.Invalid);
  const deadline = timeout < 0 ? Infinity : performance.now() + timeout;
  function poll(): number | undefined {
    const bytes = cpu.read(base, count * PollFd.Bytes).slice(),
      view = new DataView(bytes.buffer);
    let total = 0;
    for (let at = 0; at < bytes.length; at += PollFd.Bytes) {
      const events = view.getUint16(at + PollFd.Events, true),
        returned = returnedEvents(network, view.getInt32(at, true), events);
      view.setUint16(at + PollFd.Returned, returned, true);
      if (returned) total++;
    }
    if (!total && performance.now() < deadline) return undefined;
    if (count) cpu.write(base, bytes);
    return total;
  }
  return asWait(endingBy(poll, deadline), () => -1);
}
