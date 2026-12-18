const IPV4_OCTETS = 4;
const IPV4_HALF = 2;
const IPV6_GROUPS = 8;
const MAX_COMPRESSION_SPLIT = 2;
const OCTET_MAX = 255;
const HEX_RADIX = 16;
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
const DECIMAL_OCTET = /^(?:0|[1-9][0-9]{0,2})$/;
const HEX_GROUP = /^[0-9a-fA-F]{1,4}$/;
const COMPRESSION = "::";

const pack = (bytes: number[]): number =>
  bytes.reduce((value, byte) => (value << BYTE_BITS) | byte, 0);

/** inet_pton(AF_INET): exactly four decimal octets without leading zeros. */
export function parseIpv4(text: string): number[] | null {
  const parts = text.split(".");
  if (parts.length !== IPV4_OCTETS) return null;
  const octets = parts.map((part) => (DECIMAL_OCTET.test(part) ? Number(part) : NaN));
  return octets.every((octet) => octet <= OCTET_MAX) ? octets : null;
}

function groupsOf(text: string, mayEndInIpv4: boolean): number[] | null {
  if (text === "") return [];
  const parts = text.split(":");
  const groups: number[] = [];
  for (const [index, part] of parts.entries()) {
    if (mayEndInIpv4 && index === parts.length - 1 && part.includes(".")) {
      const octets = parseIpv4(part);
      if (!octets) return null;
      groups.push(pack(octets.slice(0, IPV4_HALF)), pack(octets.slice(IPV4_HALF)));
    } else if (HEX_GROUP.test(part)) {
      groups.push(parseInt(part, HEX_RADIX));
    } else {
      return null;
    }
  }
  return groups;
}

/** inet_pton(AF_INET6): eight hex groups, one "::" standing for at least one zero group, optional IPv4 tail. */
export function parseIpv6(text: string): number[] | null {
  const halves = text.split(COMPRESSION);
  if (halves.length > MAX_COMPRESSION_SPLIT) return null;
  const [head = "", tail] = halves;
  const compressed = tail !== undefined;
  const before = groupsOf(head, !compressed);
  const after = compressed ? groupsOf(tail, true) : [];
  if (!before || !after) return null;
  const missing = IPV6_GROUPS - before.length - after.length;
  if (compressed ? missing < 1 : missing !== 0) return null;
  const zeros: number[] = compressed ? new Array<number>(missing).fill(0) : [];
  return [...before, ...zeros, ...after].flatMap((group) => [
    group >> BYTE_BITS,
    group & BYTE_MASK,
  ]);
}
