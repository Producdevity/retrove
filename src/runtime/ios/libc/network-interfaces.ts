import { read32, write32, type GuestMemory } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import { WORD_BYTES } from "../abi/scalars";
import { Errno } from "./bsd-errno";
import type { GuestImport } from "./guest-imports";
import {
  AF_INET,
  AF_INET6,
  LOCAL_ADDRESS,
  SOCKADDR_BYTES,
  ipv4,
  sockaddrBytes,
  storeSocketAddress,
} from "./network-addresses";
import { ipv6Text, parseIpv4, parseIpv6 } from "./ip-text";
import type { LoopbackNetwork, LoopbackSocket } from "./loopback-network";

const Request = {
  InterfaceList: 0xc0086924,
  InterfaceFlags: 0xc0206911,
  InterfaceAddress: 0xc0206921,
  ReadableBytes: 0x4004667f,
  NonBlocking: 0x8004667e,
} as const;
export const LOOPBACK_NAME = "lo0";
const INTERFACE_NAME_BYTES = 16;
const INTERFACE_REQUEST_BYTES = INTERFACE_NAME_BYTES + SOCKADDR_BYTES;
export const LOOPBACK_FLAGS = 0x8049;
const IPV6_BYTES = 16;
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
const IPV4_OCTETS = 4;
const Ioctl = { Descriptor: 0, Request: 1, Argument: 2 } as const;
const Name = { Socket: 0, Address: 1, Length: 2 } as const;
const Convert = { Family: 0, Source: 1, Destination: 2 } as const;
const Print = { Family: 0, Source: 1, Output: 2, Size: 3 } as const;
const encoder = new TextEncoder();

export const ipv4Text = (ip: number): string =>
  Array.from({ length: IPV4_OCTETS }, (_, index) => (ip >>> (index * BYTE_BITS)) & BYTE_MASK).join(
    ".",
  );

function addressText(cpu: GuestMemory, family: number, source: number): string | undefined {
  if (family === AF_INET) return ipv4Text(read32(cpu, source));
  return family === AF_INET6 ? ipv6Text(cpu.read(source, IPV6_BYTES)) : undefined;
}

function writeSocketAddress(
  cpu: GuestMemory,
  network: LoopbackNetwork,
  a: GuestArguments,
  address: { ip: number; port: number } | undefined,
): number {
  if (!address) return network.fail(Errno.NotConnected);
  if (!a(Name.Address) || !a(Name.Length)) return network.fail(Errno.BadAddress);
  storeSocketAddress(cpu, a(Name.Address), a(Name.Length), address);
  return 0;
}

export function peerAddress(socket: LoopbackSocket): { ip: number; port: number } | undefined {
  if (socket.peer) return { ip: socket.peer.ip || LOCAL_ADDRESS, port: socket.peer.port };
  if (socket.peer === undefined && socket.remote !== undefined)
    return { ip: LOCAL_ADDRESS, port: socket.remote };
  return undefined;
}

/** SIOCGIFCONF fills an ifconf (length, buffer) with one ifreq for the loopback interface. */
function listInterfaces(cpu: GuestMemory, list: number): number {
  const capacity = read32(cpu, list),
    buffer = read32(cpu, list + WORD_BYTES),
    fits = !buffer || capacity >= INTERFACE_REQUEST_BYTES;
  if (buffer && fits) {
    const entry = new Uint8Array(INTERFACE_REQUEST_BYTES);
    entry.set(encoder.encode(LOOPBACK_NAME));
    entry.set(sockaddrBytes(LOCAL_ADDRESS, 0), INTERFACE_NAME_BYTES);
    cpu.write(buffer, entry);
  }
  write32(cpu, list, fits ? INTERFACE_REQUEST_BYTES : 0);
  return 0;
}

function control(
  cpu: GuestMemory,
  network: LoopbackNetwork,
  socket: LoopbackSocket,
  a: GuestArguments,
): number {
  const argument = a(Ioctl.Argument);
  if (!argument) return network.fail(Errno.BadAddress);
  const isLoopback = () =>
    new TextDecoder()
      .decode(cpu.read(argument, INTERFACE_NAME_BYTES))
      .startsWith(LOOPBACK_NAME + "\0");
  switch (a(Ioctl.Request)) {
    case Request.InterfaceList:
      return listInterfaces(cpu, argument);
    case Request.InterfaceFlags:
      if (!isLoopback()) return network.fail(Errno.NoDevice);
      write32(cpu, argument + INTERFACE_NAME_BYTES, LOOPBACK_FLAGS);
      return 0;
    case Request.InterfaceAddress:
      if (!isLoopback()) return network.fail(Errno.NoDevice);
      cpu.write(argument + INTERFACE_NAME_BYTES, sockaddrBytes(LOCAL_ADDRESS, 0));
      return 0;
    case Request.ReadableBytes:
      write32(
        cpu,
        argument,
        socket.rx.reduce((sum, chunk) => sum + chunk.length, 0),
      );
      return 0;
    case Request.NonBlocking:
      network.table.setNonblocking(socket.fd, read32(cpu, argument) !== 0);
      return 0;
  }
  return network.fail(Errno.InappropriateIoctl);
}

const swapHalf: GuestImport = (a) =>
  ((a(0) & BYTE_MASK) << BYTE_BITS) | ((a(0) >>> BYTE_BITS) & BYTE_MASK);
const swapWord: GuestImport = (a) => {
  const view = new DataView(new ArrayBuffer(WORD_BYTES));
  view.setUint32(0, a(0), true);
  return view.getUint32(0, false);
};

/** Socket names, interface requests and the inet_aton, inet_pton and inet_ntop conversions. */
export function interfaceImports(
  cpu: GuestMemory,
  network: LoopbackNetwork,
): Record<string, GuestImport> {
  return {
    _getsockname: (a) =>
      network.check(a(Name.Socket), (socket) =>
        writeSocketAddress(cpu, network, a, {
          ip: socket.port ? socket.ip : 0,
          port: socket.port,
        }),
      ),
    _getpeername: (a) =>
      network.check(a(Name.Socket), (socket) =>
        writeSocketAddress(cpu, network, a, peerAddress(socket)),
      ),
    _ioctl: (a) => network.check(a(Ioctl.Descriptor), (socket) => control(cpu, network, socket, a)),
    _htonl: swapWord,
    _ntohl: swapWord,
    _htons: swapHalf,
    _ntohs: swapHalf,
    _inet_aton: (a) => {
      const address = ipv4(network.text(a(0)));
      if (address === null) return 0;
      if (a(1)) write32(cpu, a(1), address);
      return 1;
    },
    _inet_pton: (a) => {
      const family = a(Convert.Family);
      const parse = family === AF_INET ? parseIpv4 : family === AF_INET6 ? parseIpv6 : undefined;
      if (!parse) return network.fail(Errno.AddressFamilyUnsupported);
      if (!a(Convert.Source) || !a(Convert.Destination)) return network.fail(Errno.BadAddress);
      const bytes = parse(network.text(a(Convert.Source)));
      if (!bytes) return 0;
      cpu.write(a(Convert.Destination), Uint8Array.from(bytes));
      return 1;
    },
    _inet_ntop: (a) => {
      const fail = (code: number) => (network.fail(code), 0);
      const text = addressText(cpu, a(Print.Family), a(Print.Source));
      if (text === undefined) return fail(Errno.AddressFamilyUnsupported);
      const bytes = encoder.encode(`${text}\0`);
      if (a(Print.Size) < bytes.length) return fail(Errno.NoSpace);
      cpu.write(a(Print.Output), bytes);
      return a(Print.Output);
    },
  };
}
