import { UUID_BYTES, uuidBytes as bytesOf } from "../foundation/uuid-text";

/** Bluetooth numbers have two or four bytes; any other identifier has all sixteen. */
const Size = { Short: 2, Medium: 4, Full: UUID_BYTES } as const;
const SIZES: readonly number[] = Object.values(Size);
const HEXADECIMAL = /^(?:[\da-f]{2})+$/iu;

/** The bytes of an identifier as text, or undefined for text that is none. */
export function uuidBytes(text: string): Uint8Array | undefined {
  if (!HEXADECIMAL.test(text.replaceAll("-", ""))) return undefined;
  const bytes = bytesOf(text);
  return isUuidSize(bytes.length) ? bytes : undefined;
}
export const isUuidSize = (length: number): boolean => SIZES.includes(length);
export { uuidText } from "../foundation/uuid-text";
