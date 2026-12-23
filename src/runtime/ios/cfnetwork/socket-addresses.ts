const Family = { V4: 2, V6: 30 } as const;
const Offset = { Length: 0, Family: 1, V4: 4, V6: 8 } as const;
const Size = { V4: 16, V6: 28, AddressV4: 4, AddressV6: 16 } as const;
const V4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|$)){4}$/u;
const GROUPS = 8;
const HEX = 16;
const BYTE_BITS = 8;

const unbracketed = (text: string): string => text.replace(/^\[(.*)\]$/u, "$1");
/** The eight groups of an IPv6 address, or undefined for other text. */
function groupsOf(text: string): number[] | undefined {
  const url = `http://[${unbracketed(text)}]/`;
  if (!text.includes(":") || !URL.canParse(url)) return undefined;
  const [head = "", tail] = new URL(url).hostname.slice(1, -1).split("::");
  const parse = (part: string): number[] =>
    part ? part.split(":").map((group) => Number.parseInt(group, HEX)) : [];
  const first = parse(head),
    last = parse(tail ?? "");
  return [...first, ...new Array<number>(GROUPS - first.length - last.length).fill(0), ...last];
}
/** Whether a text is a numeric address, which needs no name server. */
export const isAddress = (text: string): boolean => V4.test(text) || groupsOf(text) !== undefined;

/** The sockaddr_in or sockaddr_in6 of a numeric address, with port 0. */
export function socketAddress(text: string): Uint8Array {
  const groups = groupsOf(text);
  const bytes = new Uint8Array(groups ? Size.V6 : Size.V4);
  bytes[Offset.Length] = bytes.length;
  bytes[Offset.Family] = groups ? Family.V6 : Family.V4;
  if (groups)
    bytes.set(
      groups.flatMap((group) => [group >>> BYTE_BITS, group]),
      Offset.V6,
    );
  else bytes.set(text.split(".").map(Number), Offset.V4);
  return bytes;
}
/** The numeric text of the address in a sockaddr, or undefined when it holds none. */
export function addressName(bytes: Uint8Array): string | undefined {
  const family = bytes[Offset.Family];
  if (family === Family.V4 && bytes.length >= Offset.V4 + Size.AddressV4)
    return bytes.subarray(Offset.V4, Offset.V4 + Size.AddressV4).join(".");
  if (family !== Family.V6 || bytes.length < Offset.V6 + Size.AddressV6) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset + Offset.V6);
  const groups = Array.from({ length: GROUPS }, (_, index) =>
    view.getUint16(index + index).toString(HEX),
  );
  return new URL(`http://[${groups.join(":")}]/`).hostname.slice(1, -1);
}
