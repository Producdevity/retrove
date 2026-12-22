import { read32, readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import type { GuestHeap, GuestImport } from "./guest-imports";
import { isLoopbackIp, readSockaddr, SOCKADDR_BYTES } from "./network-addresses";
import {
  protocolByName,
  protocolByNumber,
  serviceByName,
  serviceByPort,
  type NamedNumber,
  type Service,
} from "./network-databases";
import { ipv4Text } from "./network-interfaces";

const LOCALHOST = "localhost";
const Eai = { Fail: 4, Family: 5, NoName: 8, Overflow: 14 } as const;
const NameFlag = { NumericHost: 0x2, NameRequired: 0x4, NumericService: 0x8 } as const;
const NameInfo = {
  Address: 0,
  Length: 1,
  Host: 2,
  HostSize: 3,
  Service: 4,
  ServiceSize: 5,
  Flags: 6,
} as const;
const HOST_ERRORS: readonly string[] = [
  "Resolver Error 0 (no error)",
  "Unknown host",
  "Host name lookup failure",
  "Unknown server error",
  "No address associated with name",
];
const STDERR = 2;
const BYTE_MASK = 0xff;
const BYTE_BITS = 8;
const PORT_MASK = 0xffff;
const encoder = new TextEncoder();
type Words = readonly number[];

/** A port between host and network byte order. */
const swapPort = (port: number): number =>
  ((port & BYTE_MASK) << BYTE_BITS) | ((port >>> BYTE_BITS) & BYTE_MASK);

/** The structure a lookup answers with: one block that the next lookup of its kind replaces. */
class SharedRecord {
  #block = 0;
  constructor(
    private readonly cpu: GuestMemory,
    private readonly heap: GuestHeap,
  ) {}
  /** Stores the words `build` makes from the addresses of `texts` and of the list of aliases. */
  store(
    texts: readonly string[],
    aliases: readonly string[],
    build: (textAt: (index: number) => number, list: number) => Words,
  ): number {
    const strings = [...texts, ...aliases].map((text) => encoder.encode(`${text}\0`));
    const count = build(() => 0, 0).length,
      list = count * WORD_BYTES,
      first = list + (aliases.length + 1) * WORD_BYTES;
    const offsets: number[] = [];
    const size = strings.reduce((at, text) => {
      offsets.push(at);
      return at + text.length;
    }, first);
    if (this.#block) this.heap.free(this.#block);
    const block = (this.#block = this.heap.zero(size));
    if (!block) return 0;
    const at = (index: number) => block + (offsets[index] ?? 0);
    strings.forEach((text, index) => this.cpu.write(at(index), text));
    aliases.forEach((_, index) =>
      write32(this.cpu, block + list + index * WORD_BYTES, at(texts.length + index)),
    );
    build(at, block + list).forEach((word, index) =>
      write32(this.cpu, block + index * WORD_BYTES, word),
    );
    return block;
  }
}

function databaseImports(cpu: GuestMemory, heap: GuestHeap): Record<string, GuestImport> {
  const protocolRecord = new SharedRecord(cpu, heap),
    serviceRecord = new SharedRecord(cpu, heap);
  const protocol = (entry: NamedNumber | undefined): number =>
    entry
      ? protocolRecord.store([entry.name], entry.aliases, (at, list) => [at(0), list, entry.number])
      : 0;
  const service = (entry: Service | undefined): number =>
    entry
      ? serviceRecord.store([entry.name, entry.protocol], entry.aliases, (at, list) => [
          at(0),
          list,
          swapPort(entry.number),
          at(1),
        ])
      : 0;
  const optional = (address: number) => (address ? readString(cpu, address) : undefined);
  return {
    _getprotobyname: (a) => protocol(protocolByName(readString(cpu, a(0)))),
    _getprotobynumber: (a) => protocol(protocolByNumber(a(0) | 0)),
    _getservbyname: (a) => service(serviceByName(readString(cpu, a(0)), optional(a(1)))),
    _getservbyport: (a) => service(serviceByPort(swapPort(a(0) & PORT_MASK), optional(a(1)))),
  };
}

/** getnameinfo: only loopback addresses have a name on the isolated device. */
function nameInfo(cpu: GuestMemory, a: GuestArguments): number {
  const address = readSockaddr(cpu, a(NameInfo.Address), SOCKADDR_BYTES);
  if (!a(NameInfo.Address)) return Eai.Fail;
  if (!address) return Eai.Family;
  const flags = a(NameInfo.Flags),
    host = a(NameInfo.Host) && a(NameInfo.HostSize),
    named = !(flags & NameFlag.NumericHost) && isLoopbackIp(address.ip);
  if (host && !named && flags & NameFlag.NameRequired) return Eai.NoName;
  const known = flags & NameFlag.NumericService ? undefined : serviceByPort(address.port);
  const store = (destination: number, size: number, text: string): boolean => {
    if (!destination || !size) return true;
    const bytes = encoder.encode(`${text}\0`);
    if (bytes.length > size) return false;
    cpu.write(destination, bytes);
    return true;
  };
  const stored =
    store(a(NameInfo.Host), a(NameInfo.HostSize), named ? LOCALHOST : ipv4Text(address.ip)) &&
    store(a(NameInfo.Service), a(NameInfo.ServiceSize), known?.name ?? String(address.port));
  return stored ? 0 : Eai.Overflow;
}

const hostErrorText = (code: number): string =>
  code < 0 ? "Resolver internal error" : (HOST_ERRORS[code] ?? "Unknown resolver error");

export interface NameServices {
  /** The guest's h_errno. */
  readonly hostError: number;
  readonly writeBytes: (fd: number, bytes: Uint8Array) => Promise<number>;
}

/** Address names, the protocol and service databases, and resolver error text. */
export function networkNameImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  { hostError, writeBytes }: NameServices,
): Record<string, GuestImport> {
  const messages = new Map<string, number>();
  return {
    ...databaseImports(cpu, heap),
    _getnameinfo: (a) => nameInfo(cpu, a),
    _hstrerror: (a) => {
      const text = hostErrorText(a(0) | 0);
      let message = messages.get(text);
      if (message === undefined) messages.set(text, (message = heap.string(text)));
      return message;
    },
    _herror: async (a) => {
      const prefix = a(0) ? readString(cpu, a(0)) : "",
        text = hostErrorText(read32(cpu, hostError) | 0);
      await writeBytes(STDERR, encoder.encode(`${prefix ? `${prefix}: ` : ""}${text}\n`));
    },
  };
}
