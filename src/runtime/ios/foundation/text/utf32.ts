const UNIT = 4;
const MAX_CODE = 0x10ffff;
const SURROGATE_FIRST = 0xd800;
const SURROGATE_LAST = 0xdfff;
const MARK = 0xfeff;

export function utf32Bytes(value: string, littleEndian: boolean): Uint8Array {
  const codes = Array.from(value, (character) => character.codePointAt(0) ?? 0);
  const view = new DataView(new ArrayBuffer(codes.length * UNIT));
  codes.forEach((code, index) => view.setUint32(index * UNIT, code, littleEndian));
  return new Uint8Array(view.buffer);
}

/** Text of UTF-32 bytes; without `littleEndian` a byte order mark decides, and else iOS's order. */
export function utf32Text(bytes: Uint8Array, littleEndian?: boolean): string | null {
  if (bytes.length % UNIT) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let start = 0,
    little = littleEndian ?? true;
  if (littleEndian === undefined && bytes.length) {
    const swapped = view.getUint32(0, false) === MARK;
    if (swapped) little = false;
    if (swapped || view.getUint32(0, true) === MARK) start = UNIT;
  }
  let text = "";
  for (let at = start; at < bytes.length; at += UNIT) {
    const code = view.getUint32(at, little);
    if (code > MAX_CODE || (code >= SURROGATE_FIRST && code <= SURROGATE_LAST)) return null;
    text += String.fromCodePoint(code);
  }
  return text;
}
