const HEX = 16;
const DIGITS_PER_BYTE = 2;
export const UUID_BYTES = 16;
export const UUID_TEXT = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu;
const GROUPS = /^(.{8})(.{4})(.{4})(.{4})(.{12})$/u;

/** The bytes the hexadecimal digits of `text` stand for. */
export function uuidBytes(text: string): Uint8Array {
  const digits = text.replaceAll("-", "");
  return Uint8Array.from({ length: digits.length / DIGITS_PER_BYTE }, (_, index) =>
    Number.parseInt(digits.slice(index * DIGITS_PER_BYTE, (index + 1) * DIGITS_PER_BYTE), HEX),
  );
}
/** Upper case hexadecimal, with dashes when the identifier has all sixteen bytes. */
export function uuidText(bytes: Uint8Array): string {
  const digits = [...bytes]
    .map((byte) => byte.toString(HEX).padStart(DIGITS_PER_BYTE, "0"))
    .join("")
    .toUpperCase();
  return digits.replace(GROUPS, "$1-$2-$3-$4-$5");
}
