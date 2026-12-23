import { ARM_CPU_TYPE, requireFormat, requireSupported, sub, view } from "./format";

const THIN_MAGIC = 0xfeedface;
const FAT_MAGIC = 0xcafebabe;
const FAT_MAGIC_SWAPPED = 0xbebafeca;
const MIN_FILE_BYTES = 4;
const FAT_HEADER_BYTES = 8;
const FAT_ENTRY_BYTES = 20;
const FatField = { Count: 4, Subtype: 4, Offset: 8, Size: 12 } as const;
const SUBTYPE_MASK = 0xffffff;
const ARM_V7_SUBTYPE = 9;

export interface SliceRange {
  readonly offset: number;
  readonly size: number;
}
/** How much of a fat file's start is enough for its table of architectures. */
export const MAX_FAT_BYTES = 4096;

/** Finds the ARM executable in a file of `length` bytes that starts with `head`. */
export function findSlice(head: Uint8Array, length: number): SliceRange {
  requireFormat(head.length >= MIN_FILE_BYTES, "truncated executable");
  const d = view(head);
  if (d.getUint32(0, true) === THIN_MAGIC) return { offset: 0, size: length };
  const magic = d.getUint32(0);
  requireSupported(
    [FAT_MAGIC, FAT_MAGIC_SWAPPED].includes(magic),
    "expected 32-bit ARM Mach-O executable",
  );
  const le = magic === FAT_MAGIC_SWAPPED;
  sub(head, 0, FAT_HEADER_BYTES, "fat header");
  const count = d.getUint32(FatField.Count, le);
  sub(head, FAT_HEADER_BYTES, count * FAT_ENTRY_BYTES, "fat architecture table");
  let fallback: SliceRange | undefined;
  for (let i = 0; i < count; i++) {
    const at = FAT_HEADER_BYTES + i * FAT_ENTRY_BYTES;
    if (d.getUint32(at, le) !== ARM_CPU_TYPE) continue;
    const slice = {
      offset: d.getUint32(at + FatField.Offset, le),
      size: d.getUint32(at + FatField.Size, le),
    };
    requireFormat(slice.offset + slice.size <= length, "invalid ARM slice range");
    if ((d.getUint32(at + FatField.Subtype, le) & SUBTYPE_MASK) === ARM_V7_SUBTYPE) return slice;
    fallback ??= slice;
  }
  requireSupported(fallback, "no 32-bit ARM slice");
  return fallback;
}
export function selectSlice(input: Uint8Array): Uint8Array {
  requireFormat(input instanceof Uint8Array, "truncated executable");
  const { offset, size } = findSlice(input, input.length);
  return input.subarray(offset, offset + size);
}
