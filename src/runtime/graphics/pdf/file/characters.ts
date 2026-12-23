const characterCode = (text: string): number => text.charCodeAt(0);
export const Char = {
  Backslash: characterCode("\\"),
  Percent: characterCode("%"),
  Slash: characterCode("/"),
  Hash: characterCode("#"),
  Open: characterCode("("),
  Close: characterCode(")"),
  Less: characterCode("<"),
  Greater: characterCode(">"),
  OpenBracket: characterCode("["),
  CloseBracket: characterCode("]"),
  Return: characterCode("\r"),
  Newline: characterCode("\n"),
  Zero: characterCode("0"),
  Seven: characterCode("7"),
  Nine: characterCode("9"),
  Tilde: characterCode("~"),
  Space: characterCode(" "),
} as const;
const SPACES = new Set(Array.from("\0\t\n\f\r ", characterCode));
const DELIMITERS = new Set(Array.from("()<>[]{}/%", characterCode));
const HEX_DIGITS = "0123456789abcdef";
const LETTER_GAP = "a".charCodeAt(0) - "A".charCodeAt(0);

export const isSpace = (byte: number | undefined): boolean =>
  byte !== undefined && SPACES.has(byte);
export const isDigit = (byte: number | undefined): boolean =>
  byte !== undefined && byte >= Char.Zero && byte <= Char.Nine;
/** Whether the byte is part of a word: neither white space nor a delimiter. */
export const isRegular = (byte: number | undefined): boolean =>
  byte !== undefined && !SPACES.has(byte) && !DELIMITERS.has(byte);
/** The value of a hexadecimal digit, or -1. */
export function hexDigit(byte: number | undefined): number {
  if (byte === undefined) return -1;
  const at = HEX_DIGITS.indexOf(String.fromCharCode(byte));
  return at >= 0 ? at : HEX_DIGITS.indexOf(String.fromCharCode(byte + LETTER_GAP));
}

const TEXT_CHUNK = 8192;
/** One character per byte. */
export function byteText(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += TEXT_CHUNK)
    text += String.fromCharCode(...bytes.subarray(at, at + TEXT_CHUNK));
  return text;
}
export const textBytes = (text: string): Uint8Array => Uint8Array.from(text, characterCode);

/** Where `text` first stands at or after `from`, or -1. */
export function findText(bytes: Uint8Array, text: string, from = 0): number {
  const wanted = textBytes(text),
    first = wanted[0] ?? 0;
  for (let at = bytes.indexOf(first, from); at >= 0; at = bytes.indexOf(first, at + 1))
    if (wanted.every((byte, index) => bytes[at + index] === byte)) return at;
  return -1;
}
export function findLastText(bytes: Uint8Array, text: string): number {
  const wanted = textBytes(text),
    first = wanted[0] ?? 0;
  for (let at = bytes.lastIndexOf(first); at >= 0; at = at ? bytes.lastIndexOf(first, at - 1) : -1)
    if (wanted.every((byte, index) => bytes[at + index] === byte)) return at;
  return -1;
}
