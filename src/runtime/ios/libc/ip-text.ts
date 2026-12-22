const IPV4_OCTETS = 4;
const IPV4_HALF = 2;
const IPV6_GROUPS = 8;
const GROUP_BYTES = 2;
const MAX_COMPRESSION_SPLIT = 2;
const OCTET_MAX = 255;
const HEX_RADIX = 16;
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
const DECIMAL_OCTET = /^(?:0|[1-9][0-9]{0,2})$/;
const HEX_GROUP = /^[0-9a-fA-F]{1,4}$/;
const COMPRESSION = "::";
const MAPPED_PREFIX_GROUPS = 5;
const COMPATIBLE_PREFIX_GROUPS = 6;
const OCTET_PAIR_MAX = 0xffff;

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

/** The first longest run of two or more zero groups, which "::" replaces. */
function zeroRun(groups: readonly number[]): { start: number; length: number } {
  let best = { start: 0, length: 1 };
  for (let start = 0; start < groups.length; start++) {
    let end = start;
    while (groups[end] === 0) end++;
    if (end - start > best.length) best = { start, length: end - start };
    start = Math.max(start, end);
  }
  return best;
}

/** inet_ntop(AF_INET6): lower-case groups, with an IPv4 tail for compatible and mapped addresses. */
export function ipv6Text(bytes: Uint8Array): string {
  const groups = Array.from(
    { length: IPV6_GROUPS },
    (_, index) =>
      ((bytes[index * GROUP_BYTES] ?? 0) << BYTE_BITS) | (bytes[index * GROUP_BYTES + 1] ?? 0),
  );
  const { start, length } = zeroRun(groups);
  const hex = groups.map((group) => group.toString(HEX_RADIX));
  if (length === 1) return hex.join(":");
  const mapped = length === MAPPED_PREFIX_GROUPS && groups[MAPPED_PREFIX_GROUPS] === OCTET_PAIR_MAX;
  if (start === 0 && (length === COMPATIBLE_PREFIX_GROUPS || mapped))
    hex.splice(-IPV4_HALF, IPV4_HALF, Array.from(bytes.slice(-IPV4_OCTETS)).join("."));
  return `${hex.slice(0, start).join(":")}${COMPRESSION}${hex.slice(start + length).join(":")}`;
}
