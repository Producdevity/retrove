import type { GuestMemory } from "../../memory/guest-memory";
import { Errno } from "./bsd-errno";
import { isLoopbackIp, LOCAL_ADDRESS, readSockaddr, storeSocketAddress } from "./network-addresses";
import { peerAddress } from "./network-interfaces";
import {
  SOCK_DGRAM,
  type LoopbackNetwork,
  type LoopbackSocket,
  type SocketResult,
} from "./loopback-network";

const Transfer = { Buffer: 1, Length: 2, Flags: 3, Address: 4, AddressLength: 5 } as const;

/** A datagram socket may name its destination once; a stream or connected socket may not. */
export function sendTo(
  cpu: GuestMemory,
  network: LoopbackNetwork,
  socket: LoopbackSocket,
  a: (index: number) => number,
): SocketResult {
  const send = (target?: number) =>
    network.send(socket, a(Transfer.Buffer), a(Transfer.Length), a(Transfer.Flags), target);
  if (!a(Transfer.Address)) return send();
  if (socket.type !== SOCK_DGRAM)
    return network.fail(socket.peer ? Errno.AlreadyConnected : Errno.NotConnected);
  if (socket.remote !== undefined) return network.fail(Errno.AlreadyConnected);
  const address = readSockaddr(cpu, a(Transfer.Address), a(Transfer.AddressLength));
  if (!address) return network.fail(Errno.Invalid);
  if (!isLoopbackIp(address.ip)) return network.fail(Errno.NetworkUnreachable);
  if (!socket.port && network.bind(socket, { ip: LOCAL_ADDRESS, port: 0 }) < 0) return -1;
  return send(address.port);
}

/** Receives like recv, then reports the sending datagram socket, or the peer of a stream. */
export function recvFrom(
  cpu: GuestMemory,
  network: LoopbackNetwork,
  socket: LoopbackSocket,
  a: (index: number) => number,
): SocketResult {
  // Other threads own the registers once the call waits.
  const into = a(Transfer.Address),
    sizeAt = a(Transfer.AddressLength);
  let source: number | undefined;
  const result = network.recv(
    socket,
    a(Transfer.Buffer),
    a(Transfer.Length),
    a(Transfer.Flags),
    (port) => {
      source = port;
    },
  );
  const report = (count: unknown): void => {
    if (typeof count !== "number" || count < 0 || !into || !sizeAt) return;
    const address =
      socket.type === SOCK_DGRAM
        ? source === undefined
          ? undefined
          : { ip: LOCAL_ADDRESS, port: source }
        : peerAddress(socket);
    if (address) storeSocketAddress(cpu, into, sizeAt, address);
  };
  if (typeof result === "number") {
    report(result);
    return result;
  }
  return {
    wait: () => {
      const count = result.wait();
      report(count);
      return count;
    },
  };
}
