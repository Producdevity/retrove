/** Addresses of a small guest executable. */
export const Header = 0x1000;
export const Code = 0x2000;
/** An executable whose section `__text` holds `words` at 0x2000. */
export function image(words: readonly number[]): Uint8Array {
  const view = new DataView(new ArrayBuffer(0x2000)),
    segment = 28,
    section = segment + 56;
  const put = (at: number, value: number) => view.setUint32(at, value, true);
  const ascii = (at: number, text: string) =>
    new TextEncoder().encode(text).forEach((byte, index) => view.setUint8(at + index, byte));
  put(0, 0xfeedface);
  put(12, 2);
  put(16, 1);
  put(segment, 1);
  put(segment + 4, 56 + 68);
  ascii(segment + 8, "__TEXT");
  put(segment + 24, Header);
  put(segment + 28, 0x2000);
  put(segment + 48, 1);
  ascii(section, "__text");
  put(section + 32, Code);
  put(section + 36, 4 * words.length);
  words.forEach((word, k) => put(Code - Header + 4 * k, word));
  return new Uint8Array(view.buffer);
}
