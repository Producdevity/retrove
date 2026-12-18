import { CFEncoding } from "../string-encodings";

const ASCII_MAX = 127;
const LATIN1_MAX = 255;
const UTF16_UNIT = 2;
const utf8 = new TextEncoder();
const FIRST_HIGH_BYTE = 0x80;
const BYTE_VALUES = 256;
const SINGLE_BYTE_LABELS = new Map<number, string>([
  [CFEncoding.MacRoman, "macintosh"],
  [CFEncoding.WindowsLatin1, "windows-1252"],
]);
const reverseTables = new Map<number, Map<string, number>>();

/** The character to byte table of a single-byte encoding whose low half is ASCII. */
function reverseTable(encoding: number, label: string): Map<string, number> {
  const known = reverseTables.get(encoding);
  if (known) return known;
  const decoder = new TextDecoder(label);
  const table = new Map<string, number>();
  for (let byte = FIRST_HIGH_BYTE; byte < BYTE_VALUES; byte++) {
    const character = decoder.decode(Uint8Array.of(byte));
    if (!table.has(character)) table.set(character, byte);
  }
  reverseTables.set(encoding, table);
  return table;
}

function singleByte(value: string, encoding: number, label: string): Uint8Array | null {
  const table = reverseTable(encoding, label);
  const bytes: number[] = [];
  for (const character of value) {
    const point = character.codePointAt(0) ?? 0;
    const byte = point < FIRST_HIGH_BYTE ? point : table.get(character);
    if (byte === undefined) return null;
    bytes.push(byte);
  }
  return Uint8Array.from(bytes);
}

export function utf16Bytes(value: string, littleEndian: boolean): Uint8Array {
  const bytes = new Uint8Array(value.length * UTF16_UNIT),
    view = new DataView(bytes.buffer);
  for (let i = 0; i < value.length; i++)
    view.setUint16(i * UTF16_UNIT, value.charCodeAt(i), littleEndian);
  return bytes;
}

export function encoded(value: string, encoding: number): Uint8Array | null {
  if (encoding === CFEncoding.UTF8) return utf8.encode(value);
  if (encoding === CFEncoding.ASCII || encoding === CFEncoding.ISOLatin1) {
    const limit = encoding === CFEncoding.ASCII ? ASCII_MAX : LATIN1_MAX;
    const points = Array.from(value, (character) => character.codePointAt(0) ?? 0);
    return points.some((point) => point > limit) ? null : Uint8Array.from(points);
  }
  if (
    encoding === CFEncoding.Unicode ||
    encoding === CFEncoding.UTF16BE ||
    encoding === CFEncoding.UTF16LE
  )
    return utf16Bytes(value, encoding !== CFEncoding.UTF16BE);
  const label = SINGLE_BYTE_LABELS.get(encoding);
  return label ? singleByte(value, encoding, label) : null;
}
