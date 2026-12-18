const UNIT_BYTES = 2;
const CHUNK = 64;

/** UTF-16LE bytes of `text`, without a terminator. */
export function encodeUtf16(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length * UNIT_BYTES);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < text.length; index++)
    view.setUint16(index * UNIT_BYTES, text.charCodeAt(index), true);
  return bytes;
}

/** Text of UTF-16 bytes; `bigEndian` selects SQLITE_UTF16BE. */
export function decodeUtf16(bytes: Uint8Array, bigEndian = false): string {
  const view = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.length - (bytes.length % UNIT_BYTES),
  );
  const units: number[] = [];
  for (let offset = 0; offset < view.byteLength; offset += UNIT_BYTES)
    units.push(view.getUint16(offset, !bigEndian));
  return String.fromCharCode(...units);
}

/** Length in bytes of a NUL-terminated UTF-16 string read through `readBytes`. */
export function utf16Length(
  host: { readBytes(pointer: number, length: number): Uint8Array },
  pointer: number,
): number {
  for (let length = 0; ; length += CHUNK) {
    const chunk = host.readBytes(pointer + length, CHUNK);
    for (let offset = 0; offset + 1 < chunk.length; offset += UNIT_BYTES)
      if (!chunk[offset] && !chunk[offset + 1]) return length + offset;
  }
}

/** UTF-8 bytes for a UTF-16 buffer read from the guest. */
export function utf16ToUtf8(bytes: Uint8Array, bigEndian = false): Uint8Array {
  return new TextEncoder().encode(decodeUtf16(bytes, bigEndian));
}
