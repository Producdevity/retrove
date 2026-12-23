const HEX = 16;
const DIGITS_PER_BYTE = 2;
/** Bluetooth numbers have two or four bytes; any other identifier has all sixteen. */
const Size = { Short: 2, Medium: 4, Full: 16 } as const;
const SIZES: readonly number[] = Object.values(Size);
const FULL_GROUPS = /^(.{8})(.{4})(.{4})(.{4})(.{12})$/u;

/** The bytes of an identifier as text, or undefined for text that is none. */
export function uuidBytes(text: string): Uint8Array | undefined {
  const digits = text.replaceAll("-", "");
  if (!/^[\da-f]+$/iu.test(digits) || !SIZES.includes(digits.length / DIGITS_PER_BYTE))
    return undefined;
  return Uint8Array.from({ length: digits.length / DIGITS_PER_BYTE }, (_, index) =>
    Number.parseInt(digits.slice(index * DIGITS_PER_BYTE, (index + 1) * DIGITS_PER_BYTE), HEX),
  );
}
export const isUuidSize = (length: number): boolean => SIZES.includes(length);

/** Upper case hexadecimal, with dashes when the identifier has all sixteen bytes. */
export function uuidText(bytes: Uint8Array): string {
  const digits = [...bytes]
    .map((byte) => byte.toString(HEX).padStart(DIGITS_PER_BYTE, "0"))
    .join("")
    .toUpperCase();
  return digits.replace(FULL_GROUPS, "$1-$2-$3-$4-$5");
}
