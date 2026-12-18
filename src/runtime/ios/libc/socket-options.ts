import { read32, write32, type GuestMemory } from "../../memory/guest-memory";
import { Errno } from "./bsd-errno";
import { SOCK_STREAM, type LoopbackNetwork, type LoopbackSocket } from "./loopback-network";

export const IPPROTO_TCP = 6;
const SOL_SOCKET = 0xffff;
const SO_ACCEPTCONN = 2;
const SO_REUSEADDR = 4;
const SO_KEEPALIVE = 8;
const SO_BROADCAST = 0x20;
const SO_ERROR = 0x1007;
const SO_TYPE = 0x1008;
const SO_NOSIGPIPE = 0x1022;
const TCP_NODELAY = 1;
const STORED_SOCKET_OPTIONS = [SO_REUSEADDR, SO_KEEPALIVE, SO_BROADCAST, SO_NOSIGPIPE];
const OPTION_BYTES = 4;
export const Option = { Socket: 0, Level: 1, Name: 2, Value: 3, Length: 4 } as const;

const keyOf = (level: number, name: number): string => level + ":" + name;

const isStored = (socket: LoopbackSocket, level: number, name: number): boolean =>
  (level === SOL_SOCKET && STORED_SOCKET_OPTIONS.includes(name)) ||
  (level === IPPROTO_TCP && name === TCP_NODELAY && socket.type === SOCK_STREAM);

/** Loopback has no packet coalescing, keepalive probes or outbound signals: the value is only remembered. */
export function setOption(
  cpu: GuestMemory,
  network: LoopbackNetwork,
  socket: LoopbackSocket,
  a: (index: number) => number,
): number {
  if (!a(Option.Value) || a(Option.Length) < OPTION_BYTES) return network.fail(Errno.Invalid);
  const level = a(Option.Level),
    name = a(Option.Name);
  if (!isStored(socket, level, name)) return network.fail(Errno.NoProtocolOption);
  socket.options ??= new Map();
  socket.options.set(keyOf(level, name), read32(cpu, a(Option.Value)));
  return 0;
}

function optionValue(socket: LoopbackSocket, level: number, name: number): number | undefined {
  if (level === SOL_SOCKET) {
    if (name === SO_TYPE) return socket.type;
    if (name === SO_ERROR) return 0;
    if (name === SO_ACCEPTCONN) return socket.listening ? 1 : 0;
  }
  return isStored(socket, level, name) ? (socket.options?.get(keyOf(level, name)) ?? 0) : undefined;
}

/** Reports the options setOption accepts, the socket type and acceptance state, and a clear SO_ERROR. */
export function getOption(
  cpu: GuestMemory,
  network: LoopbackNetwork,
  socket: LoopbackSocket,
  a: (index: number) => number,
): number {
  const value = a(Option.Value),
    lengthAt = a(Option.Length);
  if (!value || !lengthAt) return network.fail(Errno.BadAddress);
  const answer = optionValue(socket, a(Option.Level), a(Option.Name));
  if (answer === undefined) return network.fail(Errno.NoProtocolOption);
  const bytes = new Uint8Array(OPTION_BYTES);
  new DataView(bytes.buffer).setUint32(0, answer, true);
  const count = Math.min(read32(cpu, lengthAt), OPTION_BYTES);
  cpu.write(value, bytes.subarray(0, count));
  write32(cpu, lengthAt, count);
  return 0;
}
