const CHUNK = 8192;
/** Reused, because spreading a typed array into a call makes garbage for each of its bytes. */
const codes: number[] = [];

/** One character for each byte. */
export function byteString(bytes: Uint8Array): string {
  let text = "";
  for (let start = 0; start < bytes.length; start += CHUNK) {
    codes.length = Math.min(CHUNK, bytes.length - start);
    for (let at = 0; at < codes.length; at++) codes[at] = bytes[start + at] ?? 0;
    text += String.fromCharCode(...codes);
  }
  return text;
}

/** One byte for each character of `text`, up to `length` bytes and zero after its end. */
export function asciiBytes(text: string, length = text.length): Uint8Array {
  const bytes = new Uint8Array(length),
    end = Math.min(length, text.length);
  for (let at = 0; at < end; at++) bytes[at] = text.charCodeAt(at);
  return bytes;
}
