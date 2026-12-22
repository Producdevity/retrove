import { read32, write32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import { Errno } from "./bsd-errno";
import type { GuestHeap, GuestImport } from "./guest-imports";
import type { LoopbackNetwork, SocketResult } from "./loopback-network";
import { recvFrom, sendTo } from "./network-datagrams";

/** struct msghdr on 32-bit Darwin. */
const Header = {
  Name: 0,
  NameLength: 4,
  Vectors: 8,
  VectorCount: 12,
  ControlLength: 20,
  Flags: 24,
} as const;
const Message = { Socket: 0, Header: 1, Flags: 2 } as const;
const VECTOR_BYTES = 8;
const VECTOR_LIMIT = 1024;
const How = { Read: 0, Write: 1, Both: 2 } as const;

interface Span {
  readonly at: number;
  readonly size: number;
}

function readSpans(cpu: GuestMemory, header: number): Span[] | undefined {
  const count = read32(cpu, header + Header.VectorCount),
    base = read32(cpu, header + Header.Vectors);
  if (!count || count > VECTOR_LIMIT) return undefined;
  return Array.from({ length: count }, (_, index) => ({
    at: read32(cpu, base + index * VECTOR_BYTES),
    size: read32(cpu, base + index * VECTOR_BYTES + WORD_BYTES),
  }));
}

/** Runs `finish` on the byte count of a transfer, now or when it stops waiting. */
function afterwards(result: SocketResult, finish: (count: number) => void): SocketResult {
  if (typeof result === "number") {
    finish(result);
    return result;
  }
  return {
    wait: () => {
      const count = result.wait();
      if (typeof count === "number") finish(count);
      return count;
    },
  };
}

/** Read before the call can wait: other threads own the registers by the time it goes on. */
function messageArguments(a: GuestArguments): readonly [number, number, number] {
  return [a(Message.Socket), a(Message.Header), a(Message.Flags)];
}

/** sendmsg, recvmsg and shutdown on the loopback sockets. */
export function messageImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  network: LoopbackNetwork,
): Record<string, GuestImport> {
  /** One buffer stands in for the vectors, so a datagram stays whole. */
  const transfer = (
    header: number,
    run: (buffer: number, list: readonly Span[], size: number) => SocketResult,
    done: (count: number, buffer: number, list: readonly Span[]) => void,
  ): SocketResult => {
    const list = readSpans(cpu, header);
    if (!list) return network.fail(Errno.MessageSize);
    const size = list.reduce((sum, span) => sum + span.size, 0),
      buffer = heap.alloc(Math.max(1, size));
    if (!buffer) return network.fail(Errno.NoMemory);
    return afterwards(run(buffer, list, size), (count) => {
      done(count, buffer, list);
      heap.free(buffer);
    });
  };
  const send: GuestImport = (a) => {
    const [descriptor, header, flags] = messageArguments(a);
    return network.check(descriptor, (socket) =>
      transfer(
        header,
        (buffer, list, size) => {
          let at = buffer;
          for (const span of list) {
            if (span.size) cpu.write(at, cpu.read(span.at, span.size).slice());
            at += span.size;
          }
          const words = [
            descriptor,
            buffer,
            size,
            flags,
            read32(cpu, header + Header.Name),
            read32(cpu, header + Header.NameLength),
          ];
          return sendTo(cpu, network, socket, (index) => words[index] ?? 0);
        },
        () => undefined,
      ),
    );
  };
  const receive: GuestImport = (a) => {
    const [descriptor, header, flags] = messageArguments(a);
    return network.check(descriptor, (socket) =>
      transfer(
        header,
        (buffer, _list, size) => {
          const name = read32(cpu, header + Header.Name);
          const words = [descriptor, buffer, size, flags, name, name && header + Header.NameLength];
          return recvFrom(cpu, network, socket, (index) => words[index] ?? 0);
        },
        (count, buffer, list) => {
          if (count < 0) return;
          let at = buffer;
          for (const span of list) {
            const size = Math.min(span.size, buffer + count - at);
            if (size > 0) cpu.write(span.at, cpu.read(at, size).slice());
            at += Math.max(0, size);
          }
          write32(cpu, header + Header.ControlLength, 0);
          write32(cpu, header + Header.Flags, 0);
        },
      ),
    );
  };
  return {
    _sendmsg: send,
    _recvmsg: receive,
    _shutdown: shutdownImport(network),
  };
}

function shutdownImport(network: LoopbackNetwork): GuestImport {
  return (a) =>
    network.check(a(0), (socket) => {
      const how = a(1);
      if (how > How.Both) return network.fail(Errno.Invalid);
      if (!socket.peer && !socket.eof && socket.remote === undefined)
        return network.fail(Errno.NotConnected);
      if (how !== How.Write) socket.endReading();
      if (how !== How.Read) socket.endWriting();
      return 0;
    });
}
