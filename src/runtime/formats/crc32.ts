const POLYNOMIAL = 0xedb88320;
const TABLE_SIZE = 256;
const BITS_PER_BYTE = 8;
const BYTE_MASK = 0xff;
const WORD_BYTES = 4;
const Lane = { First: 0, Second: 1, Third: 2, Fourth: 3 } as const;
const Followers = { First: 3, Second: 2, Third: 1, Fourth: 0 } as const;
const Shift = { Second: 8, Third: 16, Fourth: 24 } as const;

export const crcTable = Uint32Array.from({ length: TABLE_SIZE }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < BITS_PER_BYTE; bit++)
    value = (value >>> 1) ^ (value & 1 ? POLYNOMIAL : 0);
  return value >>> 0;
});
/** The table for a byte that `zeros` more bytes follow. */
function followed(zeros: number): Int32Array {
  return Int32Array.from(crcTable, (entry) => {
    let value = entry;
    for (let count = 0; count < zeros; count++)
      value = (value >>> BITS_PER_BYTE) ^ (crcTable[value & BYTE_MASK] ?? 0);
    return value;
  });
}
const first = followed(Followers.First),
  second = followed(Followers.Second),
  third = followed(Followers.Third),
  last = followed(Followers.Fourth);

/** Takes four bytes at a time: every file of a package goes through here. */
export function crc32(initial: number, bytes: Uint8Array): number {
  const words = bytes.length - (bytes.length % WORD_BYTES);
  let crc = ~initial,
    at = 0;
  for (; at < words; at += WORD_BYTES) {
    const a = crc ^ (bytes[at + Lane.First] ?? 0),
      b = (crc >>> Shift.Second) ^ (bytes[at + Lane.Second] ?? 0),
      c = (crc >>> Shift.Third) ^ (bytes[at + Lane.Third] ?? 0),
      d = (crc >>> Shift.Fourth) ^ (bytes[at + Lane.Fourth] ?? 0);
    crc =
      (first[a & BYTE_MASK] ?? 0) ^
      (second[b & BYTE_MASK] ?? 0) ^
      (third[c & BYTE_MASK] ?? 0) ^
      (last[d & BYTE_MASK] ?? 0);
  }
  for (; at < bytes.length; at++)
    crc = (crc >>> BITS_PER_BYTE) ^ (last[(crc ^ (bytes[at] ?? 0)) & BYTE_MASK] ?? 0);
  return ~crc >>> 0;
}
