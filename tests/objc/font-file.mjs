/**
 * A TrueType file whose capital letters are glyphs 1 to 26, each `advance` units of 1000 wide.
 * `without` leaves a table out, and `damage` changes the bytes of tables.
 */
export function fontFile({ family = 'Guest', style = 'Regular', advance = 700, bold = false, italic = false, without, damage = {} } = {}) {
  const tables = new Map();
  const make = (tag, size, fill) => { const bytes = new Uint8Array(size); fill(new DataView(bytes.buffer), bytes); tables.set(tag, bytes); };
  const glyphs = 27, names = [[1, family], [2, style], [4, `${family} ${style}`], [6, `${family}-${style}`]];
  make('head', 54, d => {
    d.setUint16(18, 1000); d.setUint16(44, (bold ? 1 : 0) | (italic ? 2 : 0));
    [-50, -200, 900, 800].forEach((value, i) => d.setInt16(36 + i * 2, value)); d.setInt16(50, 1);
  });
  make('hhea', 36, d => { d.setInt16(4, 800); d.setInt16(6, -200); d.setInt16(8, 100); d.setUint16(34, glyphs); });
  make('maxp', 6, d => d.setUint16(4, glyphs));
  make('hmtx', glyphs * 4, d => { for (let i = 0; i < glyphs; i++) d.setUint16(i * 4, i ? advance : 500); });
  make('loca', (glyphs + 1) * 4, d => { for (let i = 0; i <= glyphs; i++) d.setUint32(i * 4, i ? (i - 1) * 10 : 0); });
  make('glyf', glyphs * 10, d => { for (let i = 0; i < glyphs - 1; i++) [50, 0, 650, 700].forEach((value, j) => d.setInt16(i * 10 + 2 + j * 2, value)); });
  make('cmap', 12 + 32, d => {
    d.setUint16(2, 1); d.setUint16(4, 3); d.setUint16(6, 1); d.setUint32(8, 12);
    d.setUint16(12, 4); d.setUint16(18, 4); d.setUint16(26, 90); d.setUint16(28, 0xffff);
    d.setUint16(32, 65); d.setUint16(34, 0xffff); d.setUint16(36, 0x10000 - 64); d.setUint16(38, 1);
  });
  const text = names.map(([, value]) => value).join('');
  make('name', 6 + names.length * 12 + text.length, (d, bytes) => {
    const strings = 6 + names.length * 12; let at = 0;
    d.setUint16(2, names.length); d.setUint16(4, strings);
    names.forEach(([id, value], i) => {
      d.setUint16(6 + i * 12, 1); d.setUint16(12 + i * 12, id); d.setUint16(14 + i * 12, value.length); d.setUint16(16 + i * 12, at);
      bytes.set(new TextEncoder().encode(value), strings + at); at += value.length;
    });
  });
  tables.delete(without);
  for (const [tag, change] of Object.entries(damage)) change(tables.get(tag));
  let offset = 12 + tables.size * 16;
  const out = new Uint8Array(offset + [...tables.values()].reduce((sum, bytes) => sum + bytes.length, 0)), data = new DataView(out.buffer);
  data.setUint16(4, tables.size);
  [...tables].forEach(([tag, bytes], i) => {
    out.set(new TextEncoder().encode(tag), 12 + i * 16);
    data.setUint32(20 + i * 16, offset); data.setUint32(24 + i * 16, bytes.length);
    out.set(bytes, offset); offset += bytes.length;
  });
  return out;
}
