/** struct sockaddr_dl, whose data holds the name and then the hardware address. */
const Link = { Length: 0, Family: 1, Index: 2, Type: 4, NameLength: 5, AddressLength: 6 } as const;
const LINK_DATA = 8;
export const LINK_BYTES = 20;
export const AF_LINK = 18;
/** struct if_data: counters stay zero, as no traffic leaves the isolated device. */
const Counters = { Type: 0, AddressLength: 3, Mtu: 8 } as const;
export const COUNTER_BYTES = 96;
/** struct if_msghdr up to its if_data. */
const Message = { Length: 0, Version: 2, Type: 3, Addresses: 4, Flags: 8, Index: 12 } as const;
const MESSAGE_BYTES = 16;
const RTM_VERSION = 5;
const RTM_IFINFO = 0xe;
const RTA_IFP = 0x10;
const InterfaceType = { Ethernet: 6, Loopback: 24 } as const;
export const LOOPBACK_NAME = "lo0";
export const LOOPBACK_FLAGS = 0x8049;
/** Broadcast, simplex and multicast, but neither up nor running: the device has no network. */
const OFFLINE_FLAGS = 0x8802;

/** The locally administered address iOS 7 gives apps in place of the real one. */
const LOCALLY_ADMINISTERED = 2;
const PRIVATE_ADDRESS = [LOCALLY_ADMINISTERED, 0, 0, 0, 0, 0];

export interface NetworkLink {
  readonly name: string;
  readonly index: number;
  readonly flags: number;
  readonly type: number;
  readonly mtu: number;
  readonly hardware: readonly number[];
}
/** The interfaces of the isolated device. */
export const NETWORK_LINKS: readonly NetworkLink[] = [
  {
    name: LOOPBACK_NAME,
    index: 1,
    flags: LOOPBACK_FLAGS,
    type: InterfaceType.Loopback,
    mtu: 16384,
    hardware: [],
  },
  {
    name: "en0",
    index: 2,
    flags: OFFLINE_FLAGS,
    type: InterfaceType.Ethernet,
    mtu: 1500,
    hardware: PRIVATE_ADDRESS,
  },
];

export function linkAddress(link: NetworkLink): Uint8Array {
  const bytes = new Uint8Array(LINK_BYTES),
    name = new TextEncoder().encode(link.name);
  bytes[Link.Length] = LINK_BYTES;
  bytes[Link.Family] = AF_LINK;
  bytes[Link.Index] = link.index;
  bytes[Link.Type] = link.type;
  bytes[Link.NameLength] = name.length;
  bytes[Link.AddressLength] = link.hardware.length;
  bytes.set(name, LINK_DATA);
  bytes.set(link.hardware, LINK_DATA + name.length);
  return bytes;
}
export function linkCounters(link: NetworkLink): Uint8Array {
  const bytes = new Uint8Array(COUNTER_BYTES);
  bytes[Counters.Type] = link.type;
  bytes[Counters.AddressLength] = link.hardware.length;
  new DataView(bytes.buffer).setUint32(Counters.Mtu, link.mtu, true);
  return bytes;
}
/** What the routing table lists for one interface, or for all with index 0. */
export function linkMessages(index: number): Uint8Array | undefined {
  const links = NETWORK_LINKS.filter((link) => !index || link.index === index);
  if (!links.length) return undefined;
  const size = MESSAGE_BYTES + COUNTER_BYTES + LINK_BYTES,
    bytes = new Uint8Array(links.length * size);
  links.forEach((link, n) => {
    const at = n * size,
      view = new DataView(bytes.buffer, at);
    view.setUint16(Message.Length, size, true);
    view.setUint8(Message.Version, RTM_VERSION);
    view.setUint8(Message.Type, RTM_IFINFO);
    view.setUint32(Message.Addresses, RTA_IFP, true);
    view.setUint32(Message.Flags, link.flags, true);
    view.setUint16(Message.Index, link.index, true);
    bytes.set(linkCounters(link), at + MESSAGE_BYTES);
    bytes.set(linkAddress(link), at + MESSAGE_BYTES + COUNTER_BYTES);
  });
  return bytes;
}
