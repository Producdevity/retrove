/** A TrueType file with squares for letters: A is the lower left quarter of the em, B the upper right one. `more` adds or replaces tables. */
export const words = (...values) => values.flatMap(value => [(value >> 8) & 255, value & 255]);
export const long = value => words(value >>> 16, value & 0xffff);
export function squareFont(more = {}) {
  const square = [...words(1, 0, 0, 500, 500), ...words(3), ...words(0), 1, 1, 1, 1, ...words(0, 500, 0, -500), ...words(0, 0, 500, 0), 0, 0];
  const moved = [...words(0xffff, 500, 500, 1000, 1000), ...words(0x0003, 1, 500, 500)];
  const names = [...'\x01A\x05other'].map(c => c.charCodeAt(0));
  const tables = {
    head: [...long(0x10000), ...Array(14).fill(0), ...words(1000), ...Array(16).fill(0), ...words(0, 0, 1000, 1000), ...words(0, 8, 2, 1, 0)],
    hhea: [...long(0x10000), ...words(1000, 0, 0), ...Array(24).fill(0), ...words(3)],
    maxp: [...long(0x10000), ...words(3)],
    hmtx: words(1000, 0, 1000, 0, 1000, 500),
    loca: [0, 0, square.length, square.length + moved.length].flatMap(long),
    glyf: [...square, ...moved],
    cmap: [...words(0, 1, 3, 1), ...long(12), ...words(4, 32, 0, 4, 4, 1, 0, 66, 0xffff, 0, 65, 0xffff, 0x10000 - 64, 1, 0, 0)],
    post: [...long(0x20000), ...Array(28).fill(0), ...words(3, 0, 258, 259), ...names],
    ...more,
  };
  const entries = Object.entries(tables);
  let at = 12 + entries.length * 16;
  const directory = [], body = [];
  for (const [tag, bytes] of entries) {
    const padded = [...bytes, ...Array((4 - bytes.length % 4) % 4).fill(0)];
    directory.push(...[...tag].map(c => c.charCodeAt(0)), ...long(0), ...long(at), ...long(bytes.length));
    body.push(...padded); at += padded.length;
  }
  return Uint8Array.from([...long(0x10000), ...words(entries.length, 0, 0, 0), ...directory, ...body]);
}
