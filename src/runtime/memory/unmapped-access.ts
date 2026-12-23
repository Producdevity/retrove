const PAGE = 4096;
const HEX = 16;

/** The runtime read or wrote guest memory for a host function where nothing is mapped. */
export class UnmappedAccess extends Error {
  readonly faultAccess: string;
  constructor(
    readonly kind: "read" | "write",
    readonly faultAddress: number,
    message = `Guest memory ${kind} failed: Invalid memory ${kind} (unmapped) at 0x${faultAddress.toString(HEX)}`,
  ) {
    super(message);
    this.faultAccess = `unmapped ${kind}`;
  }
}

/** The first address of a range whose page is not mapped, as an access in order finds it. */
export function firstUnmapped(
  address: number,
  size: number,
  mapped: (address: number) => boolean,
): number {
  const end = address + size;
  let at = address;
  while (at + PAGE < end && mapped(at >>> 0)) at += PAGE - ((at >>> 0) % PAGE);
  return at >>> 0;
}
