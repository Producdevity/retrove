import { readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import { Errno } from "./bsd-errno";
import type { GuestHeap, GuestImport } from "./guest-imports";
import { LOCAL_ADDRESS, SOCKADDR_BYTES, sockaddrBytes } from "./network-addresses";
import {
  COUNTER_BYTES,
  LINK_BYTES,
  linkAddress,
  linkCounters,
  LOOPBACK_NAME,
  NETWORK_LINKS,
  type NetworkLink,
} from "./network-links";

const NETMASK_FIRST_BYTE = 255;
const NAME_BYTES = 16;
/** struct if_nameindex, with the names after the zeroed terminator. */
const NAME_INDEX_BYTES = 8;
/** struct ifaddrs, followed here by what one entry points to. */
const IFADDRS_BYTES = 28;
const Entry = {
  Name: IFADDRS_BYTES,
  Address: IFADDRS_BYTES + NAME_BYTES,
  Mask: IFADDRS_BYTES + NAME_BYTES + SOCKADDR_BYTES,
  Counters: IFADDRS_BYTES + NAME_BYTES + LINK_BYTES,
  Bytes:
    IFADDRS_BYTES +
    NAME_BYTES +
    Math.max(LINK_BYTES + COUNTER_BYTES, SOCKADDR_BYTES + SOCKADDR_BYTES),
} as const;
const encoder = new TextEncoder();

/** if_nametoindex and its relatives, and getifaddrs. */
export function linkImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  fail: (errno: number) => number,
): Record<string, GuestImport> {
  const lists = new Set<number>();
  const release: GuestImport = (a) => {
    if (lists.delete(a(0))) heap.free(a(0));
  };
  const allocate = (size: number): number => {
    const list = heap.zero(size);
    if (list) lists.add(list);
    else fail(Errno.NoMemory);
    return list;
  };
  const name = (at: number, link: NetworkLink): void => {
    cpu.write(at, encoder.encode(link.name + "\0"));
  };
  /** Every interface has a link-level entry; only the loopback one has an address. */
  const entries = NETWORK_LINKS.flatMap((link) =>
    link.name === LOOPBACK_NAME ? [{ link }, { link, ip: LOCAL_ADDRESS }] : [{ link }],
  );
  return {
    _if_nametoindex: (a) => {
      const wanted = readString(cpu, a(0)),
        link = NETWORK_LINKS.find((link) => link.name === wanted);
      if (!link) fail(Errno.NoDevice);
      return link?.index ?? 0;
    },
    _if_indextoname: (a) => {
      const link = NETWORK_LINKS.find((link) => link.index === a(0));
      if (link) name(a(1), link);
      else fail(Errno.NoDevice);
      return link ? a(1) : 0;
    },
    _if_nameindex: () => {
      const names = (NETWORK_LINKS.length + 1) * NAME_INDEX_BYTES,
        list = allocate(names + NETWORK_LINKS.length * NAME_BYTES);
      if (!list) return 0;
      NETWORK_LINKS.forEach((link, n) => {
        const text = list + names + n * NAME_BYTES;
        write32(cpu, list + n * NAME_INDEX_BYTES, link.index);
        write32(cpu, list + n * NAME_INDEX_BYTES + WORD_BYTES, text);
        name(text, link);
      });
      return list;
    },
    _if_freenameindex: release,
    _getifaddrs: (a) => {
      if (!a(0)) return fail(Errno.BadAddress);
      const list = allocate(entries.length * Entry.Bytes);
      if (!list) return -1;
      entries.forEach((entry, n) => {
        const { link } = entry,
          at = list + n * Entry.Bytes,
          next = n + 1 < entries.length ? at + Entry.Bytes : 0,
          ip = "ip" in entry ? entry.ip : undefined;
        name(at + Entry.Name, link);
        cpu.write(at + Entry.Address, ip ? sockaddrBytes(ip, 0) : linkAddress(link));
        if (ip) cpu.write(at + Entry.Mask, sockaddrBytes(NETMASK_FIRST_BYTE, 0));
        else cpu.write(at + Entry.Counters, linkCounters(link));
        const mask = ip ? at + Entry.Mask : 0,
          counters = ip ? 0 : at + Entry.Counters;
        [next, at + Entry.Name, link.flags, at + Entry.Address, mask, 0, counters].forEach(
          (value, index) => {
            write32(cpu, at + WORD_BYTES * index, value);
          },
        );
      });
      write32(cpu, a(0), list);
      return 0;
    },
    _freeifaddrs: release,
  };
}
