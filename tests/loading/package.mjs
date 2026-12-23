import {crc32} from 'node:zlib';
import {CODE_OFFSET, CONST_BYTES, IMPORTS, PAGE, TEXT} from './program.mjs';

const encoder = new TextEncoder();
function words(...values) {
  const bytes = new Uint8Array(4 * values.length), view = new DataView(bytes.buffer);
  values.forEach((value, k) => view.setUint32(4 * k, value >>> 0, true));
  return bytes;
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
const name16 = text => { const out = new Uint8Array(16); out.set(encoder.encode(text)); return out; };
const section = (name, segment, address, size, offset, flags) =>
  concat(name16(name), name16(segment), words(address, size, offset, 2, 0, 0, flags, 0, 0));
const segment = (name, address, size, offset, fileSize, protection, ...sections) =>
  concat(words(1, 56 + 68 * sections.length), name16(name), words(address, size, offset, fileSize, protection, protection, sections.length, 0), ...sections);
function padded(kind, fixed, text) {
  let payload = concat(fixed, encoder.encode(text + '\0'));
  payload = concat(payload, new Uint8Array((4 - payload.length % 4) % 4));
  return concat(words(kind, 8 + payload.length), payload);
}
const dylib = path => padded(0xc, words(24, 2, 0x10000, 0x10000), path);

const uleb = value => (value < 0x80 ? [value] : [value & 0x7f | 0x80, ...uleb(value >> 7)]);

/** The export trie of `symbols`, [name, address] pairs: a root with one leaf for each. */
function exportTrie(symbols) {
  if (!symbols.length) return new Uint8Array(0);
  const leaves = symbols.map(([, address]) => Uint8Array.of(uleb(address - TEXT).length + 1, 0, ...uleb(address - TEXT), 0));
  // Two bytes hold every offset, so the root has a size before the offsets are known.
  const wide = value => [value & 0x7f | 0x80, value >> 7];
  let at = 2 + symbols.reduce((sum, [name]) => sum + name.length + 3, 0);
  const edges = symbols.map(([name], k) => { const edge = [...encoder.encode(name + '\0'), ...wide(at)]; at += leaves[k].length; return edge; });
  return concat(Uint8Array.of(0, symbols.length, ...edges.flat()), ...leaves);
}

/** An MH_EXECUTE image for `program()`: __TEXT, __DATA (import slots, an initializer, variables) and __LINKEDIT.
 * `built` may bring its own `imports`, room for their slots, `constBytes`, `exports`, and more `libraries` to link. */
export function macho(built) {
  const {code, textPages, dataPages, variables, init, imports = IMPORTS, constBytes = CONST_BYTES, exports = [], libraries = []} = built;
  const varsOffset = constBytes + 8;
  const data = TEXT + textPages * PAGE, link = data + dataPages * PAGE;
  const rebase = Uint8Array.of(0x11, 0x22, ...uleb(constBytes), 0x51, 0);
  const bind = concat(Uint8Array.of(0x51, 0x72, 0), ...imports.map(symbol => concat(Uint8Array.of(0x11, 0x40), encoder.encode(symbol + '\0'), Uint8Array.of(0x90))), Uint8Array.of(0));
  const trie = exportTrie(exports), linkedit = concat(rebase, bind, trie);
  const textOffset = 0, dataOffset = textPages * PAGE, linkOffset = dataOffset + dataPages * PAGE;
  const commands = [
    segment('__PAGEZERO', 0, TEXT, 0, 0, 0),
    segment('__TEXT', TEXT, textPages * PAGE, textOffset, textPages * PAGE, 5,
      section('__text', '__TEXT', TEXT + CODE_OFFSET, code.length, CODE_OFFSET, 0x80000400)),
    segment('__DATA', data, dataPages * PAGE, dataOffset, dataPages * PAGE, 3,
      section('__const', '__DATA', data, constBytes, dataOffset, 0),
      section('__mod_init_func', '__DATA', data + constBytes, 4, dataOffset + constBytes, 9),
      section('__data', '__DATA', data + varsOffset, dataPages * PAGE - varsOffset, dataOffset + varsOffset, 0)),
    segment('__LINKEDIT', link, PAGE * Math.ceil(linkedit.length / PAGE), linkOffset, linkedit.length, 1),
    padded(0xe, words(12), '/usr/lib/dyld'),
    ...['/usr/lib/libSystem.B.dylib', ...libraries].map(dylib),
    words(0x25, 16, 0x70100, 0x70100),
    concat(words(0x80000028, 24), words(CODE_OFFSET, 0, 0, 0)),
    words(0x80000022, 48, linkOffset, rebase.length, linkOffset + rebase.length, bind.length, 0, 0, 0, 0, trie.length && linkOffset + rebase.length + bind.length, trie.length),
  ];
  const header = words(0xfeedface, 12, 9, 2, commands.length, commands.reduce((sum, c) => sum + c.length, 0), 0x85);
  const image = new Uint8Array(linkOffset + linkedit.length);
  const headers = concat(header, ...commands);
  if (headers.length > CODE_OFFSET) throw new Error('load commands overflow');
  image.set(headers, 0);
  image.set(code, CODE_OFFSET);
  image.set(variables, dataOffset + varsOffset);
  new DataView(image.buffer).setUint32(dataOffset + constBytes, init, true);
  image.set(linkedit, linkOffset);
  return image;
}

const INFO = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Loading</string>
<key>CFBundleIdentifier</key><string>local.runtime.loading</string>
<key>CFBundleName</key><string>Loading benchmark</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>MinimumOSVersion</key><string>7.1</string>
</dict></plist>
`;

/** A stored (uncompressed) ZIP holding Payload/Loading.app with the executable and Info.plist. */
export function ipa(executable) {
  const files = [['Payload/Loading.app/Info.plist', encoder.encode(INFO)], ['Payload/Loading.app/Loading', executable]];
  const locals = [], centrals = [];
  let offset = 0;
  for (const [path, bytes] of files) {
    const name = encoder.encode(path), crc = crc32(bytes), size = bytes.length;
    const local = new Uint8Array(30), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true); lv.setUint32(22, size, true); lv.setUint16(26, name.length, true);
    const central = new Uint8Array(46), cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 0x0314, true); cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, size, true); cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true); cv.setUint32(38, 0o100755 << 16, true); cv.setUint32(42, offset, true);
    locals.push(local, name, bytes);
    centrals.push(central, name);
    offset += local.length + name.length + size;
  }
  const directory = concat(...centrals), end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, directory.length, true); ev.setUint32(16, offset, true);
  return new Blob([concat(...locals, directory, end)]);
}
