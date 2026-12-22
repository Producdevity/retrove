import { read32, readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import { Errno } from "./bsd-errno";
import { UINT32_MAX, type GuestHeap, type GuestImport } from "./guest-imports";
import { serviceByName } from "./network-databases";
import { ipv4Text, LOOPBACK_FLAGS, LOOPBACK_NAME } from "./network-interfaces";
import { AF_INET, ipv4, LOCAL_ADDRESS, SOCKADDR_BYTES, sockaddrBytes } from "./network-addresses";
import { SOCK_DGRAM, SOCK_STREAM } from "./loopback-network";

// Darwin EAI_* codes; only loopback and numeric IPv4 names resolve on the isolated device.
const EAI = { Family: 5, Memory: 6, NoName: 8, Service: 9, SockType: 10 } as const;
const GAI_MESSAGES: readonly string[] = [
  "Unknown error",
  "Address family for nodename not supported",
  "Temporary failure in name resolution",
  "Invalid value for ai_flags",
  "Non-recoverable failure in name resolution",
  "ai_family not supported",
  "Memory allocation failure",
  "No address associated with nodename",
  "nodename nor servname provided, or not known",
  "servname not supported for ai_socktype",
  "ai_socktype not supported",
  "System error",
  "Bad hints",
  "ai_protocol not supported",
  "argument buffer overflow",
];
/** h_errno values. */
const HostError = { None: 0, NotFound: 1 } as const;
const AI_PASSIVE = 1;
const LOCALHOST_NAMES = ["localhost", "localhost.localdomain"];
const MAX_PORT = 65536;
const IPPROTO_TCP = 6;
const IPPROTO_UDP = 17;
const ADDRINFO_BYTES = 48;
const ADDRINFO_ADDRESS = 32;
const Hints = { Flags: 0, Family: 4, SocketType: 8 } as const;
const GetAddrInfo = { Node: 0, Service: 1, Hints: 2, Result: 3 } as const;
const IFADDRS_BYTES = 64;
const IFADDRS_NAME = 28;
const IFADDRS_ADDRESS = 32;
const IFADDRS_MASK = 48;
const NETMASK_FIRST_BYTE = 255;
const LOOPBACK_INDEX = 1;
/** struct if_nameindex: one entry, the zeroed terminator, then the name. */
const IF_NAMEINDEX_BYTES = 20;
const IF_NAMEINDEX_NAME = 16;
const HOSTENT_BYTES = 296;
const Hostent = {
  Name: 0,
  Aliases: 4,
  AddressType: 8,
  Length: 12,
  AddressList: 16,
  AliasList: 20,
  Addresses: 24,
  Address: 32,
  NameText: 40,
} as const;
const HOSTENT_NAME_LIMIT = 255;
const IPV4_LENGTH = 4;
const NTOA_BYTES = 16;
const encoder = new TextEncoder();

function servicePort(service: string): number | null {
  if (!service) return 0;
  if (/^\d+$/.test(service)) return Number(service) < MAX_PORT ? Number(service) : null;
  return serviceByName(service)?.number ?? null;
}

function hostAddress(name: string): number | null {
  return ipv4(name) ?? (LOCALHOST_NAMES.includes(name.toLowerCase()) ? LOCAL_ADDRESS : null);
}

function addressInfoImports(cpu: GuestMemory, heap: GuestHeap): Record<string, GuestImport> {
  const addressInfos = new Set<number>(),
    gaiMessages = new Map<number, number>();
  function addressInfo(a: (n: number) => number): number {
    const node = a(GetAddrInfo.Node) ? readString(cpu, a(GetAddrInfo.Node)) : "",
      service = a(GetAddrInfo.Service) ? readString(cpu, a(GetAddrInfo.Service)) : "",
      hints = a(GetAddrInfo.Hints);
    const flags = hints ? read32(cpu, hints + Hints.Flags) : 0,
      family = hints ? read32(cpu, hints + Hints.Family) : 0,
      socktype = hints ? read32(cpu, hints + Hints.SocketType) || SOCK_STREAM : SOCK_STREAM;
    if (!node && !service) return EAI.NoName;
    if (family !== 0 && family !== AF_INET) return EAI.Family;
    if (socktype !== SOCK_STREAM && socktype !== SOCK_DGRAM) return EAI.SockType;
    const number = servicePort(service);
    if (number === null) return EAI.Service;
    const ip = node ? hostAddress(node) : flags & AI_PASSIVE ? 0 : LOCAL_ADDRESS;
    if (ip === null) return EAI.NoName;
    const info = heap.zero(ADDRINFO_BYTES);
    if (!info) return EAI.Memory;
    [
      flags,
      AF_INET,
      socktype,
      socktype === SOCK_STREAM ? IPPROTO_TCP : IPPROTO_UDP,
      SOCKADDR_BYTES,
      0,
      info + ADDRINFO_ADDRESS,
      0,
    ].forEach((value, index) => {
      write32(cpu, info + WORD_BYTES * index, value);
    });
    cpu.write(info + ADDRINFO_ADDRESS, sockaddrBytes(ip, number));
    addressInfos.add(info);
    write32(cpu, a(GetAddrInfo.Result), info);
    return 0;
  }
  return {
    _getaddrinfo: addressInfo,
    _freeaddrinfo: (a) => {
      if (addressInfos.delete(a(0))) heap.free(a(0));
    },
    _gai_strerror: (a) => {
      let message = gaiMessages.get(a(0));
      if (message === undefined) {
        const text = (GAI_MESSAGES[a(0)] ?? "Unknown error") + "\0";
        message = heap.zero(text.length);
        cpu.write(message, encoder.encode(text));
        gaiMessages.set(a(0), message);
      }
      return message;
    },
  };
}

function interfaceImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  fail: (errno: number) => number,
): Record<string, GuestImport> {
  const interfaces = new Set<number>();
  const release: GuestImport = (a) => {
    if (interfaces.delete(a(0))) heap.free(a(0));
  };
  return {
    _if_nametoindex: (a) => {
      if (readString(cpu, a(0)) === LOOPBACK_NAME) return LOOPBACK_INDEX;
      fail(Errno.NoDevice);
      return 0;
    },
    _if_indextoname: (a) => {
      if (a(0) !== LOOPBACK_INDEX) {
        fail(Errno.NoDevice);
        return 0;
      }
      cpu.write(a(1), encoder.encode(LOOPBACK_NAME + "\0"));
      return a(1);
    },
    _if_nameindex: () => {
      const list = heap.zero(IF_NAMEINDEX_BYTES),
        name = list + IF_NAMEINDEX_NAME;
      if (!list) {
        fail(Errno.NoMemory);
        return 0;
      }
      write32(cpu, list, LOOPBACK_INDEX);
      write32(cpu, list + WORD_BYTES, name);
      cpu.write(name, encoder.encode(LOOPBACK_NAME + "\0"));
      interfaces.add(list);
      return list;
    },
    _if_freenameindex: release,
    _getifaddrs: (a) => {
      if (!a(0)) return fail(Errno.BadAddress);
      const pointer = heap.zero(IFADDRS_BYTES);
      if (!pointer) return fail(Errno.NoMemory);
      const name = pointer + IFADDRS_NAME,
        address = pointer + IFADDRS_ADDRESS,
        mask = pointer + IFADDRS_MASK;
      cpu.write(name, encoder.encode(LOOPBACK_NAME + "\0"));
      cpu.write(address, sockaddrBytes(LOCAL_ADDRESS, 0));
      cpu.write(mask, sockaddrBytes(NETMASK_FIRST_BYTE, 0));
      [0, name, LOOPBACK_FLAGS, address, mask, 0, 0].forEach((value, index) => {
        write32(cpu, pointer + WORD_BYTES * index, value);
      });
      interfaces.add(pointer);
      write32(cpu, a(0), pointer);
      return 0;
    },
    _freeifaddrs: release,
  };
}

/** Host lookups by name and address, which answer in one shared hostent. */
function nameImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  setHostError: (code: number) => void,
): Record<string, GuestImport> {
  let ntoa: number | undefined, host: number | undefined;
  const entry = (name: string, ip: number | null): number => {
    const bytes = encoder.encode(name + "\0");
    if (ip === null || bytes.length > HOSTENT_NAME_LIMIT) {
      setHostError(HostError.NotFound);
      return 0;
    }
    setHostError(HostError.None);
    host ??= heap.zero(HOSTENT_BYTES);
    cpu.write(host + Hostent.NameText, bytes);
    write32(cpu, host + Hostent.Name, host + Hostent.NameText);
    write32(cpu, host + Hostent.Aliases, host + Hostent.AliasList);
    write32(cpu, host + Hostent.AddressType, AF_INET);
    write32(cpu, host + Hostent.Length, IPV4_LENGTH);
    write32(cpu, host + Hostent.AddressList, host + Hostent.Addresses);
    write32(cpu, host + Hostent.Addresses, host + Hostent.Address);
    write32(cpu, host + Hostent.Address, ip);
    return host;
  };
  const byName = (pointer: number, family: number): number => {
    const name = readString(cpu, pointer);
    return entry(name, family === AF_INET ? hostAddress(name) : null);
  };
  return {
    _inet_addr: (a) => ipv4(readString(cpu, a(0))) ?? UINT32_MAX,
    _inet_ntoa: (a) => {
      ntoa ??= heap.zero(NTOA_BYTES);
      cpu.write(ntoa, encoder.encode(ipv4Text(a(0)) + "\0"));
      return ntoa;
    },
    _gethostbyname: (a) => byName(a(0), AF_INET),
    _gethostbyname2: (a) => byName(a(0), a(1)),
    _gethostbyaddr: (a) => {
      const readable = a(0) && a(1) === IPV4_LENGTH && a(Argument.Third) === AF_INET,
        ip = readable ? read32(cpu, a(0)) : 0;
      return entry("localhost", ip === LOCAL_ADDRESS ? ip : null);
    },
  };
}

export function resolverImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  fail: (errno: number) => number,
  setHostError: (code: number) => void,
): Record<string, GuestImport> {
  return {
    ...nameImports(cpu, heap, setHostError),
    ...interfaceImports(cpu, heap, fail),
    ...addressInfoImports(cpu, heap),
  };
}
