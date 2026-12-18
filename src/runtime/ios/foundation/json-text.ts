const NUL = 0x00;
const FF = 0xff;
const FE = 0xfe;
const EF = 0xef;
const BB = 0xbb;
const BF = 0xbf;
const BYTE_ORDER_MARK = {
  UTF8: [EF, BB, BF],
  UTF16BigEndian: [FE, FF],
  UTF16LittleEndian: [FF, FE],
  UTF32BigEndian: [NUL, NUL, FE, FF],
  UTF32LittleEndian: [FF, FE, NUL, NUL],
} as const;
const UTF32_UNIT_BYTES = 4;
const UTF16_UNIT_BYTES = 2;
const MAX_CODE_POINT = 0x10ffff;
const SURROGATE_FIRST = 0xd800;
const SURROGATE_LAST = 0xdfff;
const DETECTION_BYTES = 4;
type Encoding = "utf-8" | "utf-16le" | "utf-16be" | "utf-32le" | "utf-32be";

const startsWith = (bytes: Uint8Array, prefix: readonly number[]): boolean =>
  prefix.every((byte, index) => bytes[index] === byte);

/** JSON text is UTF-8, UTF-16 or UTF-32; a byte order mark or the position of NULs says which. */
function detect(bytes: Uint8Array): { encoding: Encoding; skip: number } {
  if (startsWith(bytes, BYTE_ORDER_MARK.UTF32LittleEndian))
    return { encoding: "utf-32le", skip: UTF32_UNIT_BYTES };
  if (startsWith(bytes, BYTE_ORDER_MARK.UTF32BigEndian))
    return { encoding: "utf-32be", skip: UTF32_UNIT_BYTES };
  if (startsWith(bytes, BYTE_ORDER_MARK.UTF8))
    return { encoding: "utf-8", skip: BYTE_ORDER_MARK.UTF8.length };
  if (startsWith(bytes, BYTE_ORDER_MARK.UTF16LittleEndian))
    return { encoding: "utf-16le", skip: UTF16_UNIT_BYTES };
  if (startsWith(bytes, BYTE_ORDER_MARK.UTF16BigEndian))
    return { encoding: "utf-16be", skip: UTF16_UNIT_BYTES };
  const [first = 1, second = 1, third = 1, fourth = 1] = bytes.subarray(0, DETECTION_BYTES);
  const wide = bytes.length >= DETECTION_BYTES;
  if (wide && !first && !second && !third) return { encoding: "utf-32be", skip: 0 };
  if (wide && !second && !third && !fourth) return { encoding: "utf-32le", skip: 0 };
  if (!first && second) return { encoding: "utf-16be", skip: 0 };
  if (first && !second) return { encoding: "utf-16le", skip: 0 };
  return { encoding: "utf-8", skip: 0 };
}

function decodeUtf32(bytes: Uint8Array, littleEndian: boolean): string | undefined {
  if (bytes.length % UTF32_UNIT_BYTES) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const points: number[] = [];
  for (let offset = 0; offset < bytes.length; offset += UTF32_UNIT_BYTES) {
    const point = view.getUint32(offset, littleEndian);
    if (point > MAX_CODE_POINT || (point >= SURROGATE_FIRST && point <= SURROGATE_LAST))
      return undefined;
    points.push(point);
  }
  return String.fromCodePoint(...points);
}

/** The text of JSON data, or undefined when the bytes are not valid in their encoding. */
export function decodeJsonText(bytes: Uint8Array): string | undefined {
  const { encoding, skip } = detect(bytes);
  const body = bytes.subarray(skip);
  if (encoding === "utf-32le" || encoding === "utf-32be")
    return decodeUtf32(body, encoding === "utf-32le");
  try {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(body);
  } catch {
    return undefined;
  }
}
