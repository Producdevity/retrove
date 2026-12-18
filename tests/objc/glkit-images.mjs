import {deflateRawSync, crc32} from 'node:zlib';

const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])), 8 + data.length);
  return out;
};
/** An Apple-optimized PNG (CgBI) from premultiplied BGRA pixels, which the runtime decodes without a browser. */
export function cgbiPng(width, height, bgra) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = [];
  for (let y = 0; y < height; y++) rows.push(Buffer.from([0]), Buffer.from(bgra.slice(y * width * 4, (y + 1) * width * 4)));
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('CgBI', Buffer.alloc(4)), chunk('IHDR', header),
    chunk('IDAT', deflateRawSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0)),
  ]));
}
/** A PVR v3 header and payload. */
export function pvr3(width, height, format, payload, mipmaps = 1) {
  const header = Buffer.alloc(52);
  header.writeUInt32LE(0x03525650, 0); header.writeUInt32LE(format, 8);
  header.writeUInt32LE(height, 24); header.writeUInt32LE(width, 28);
  header.writeUInt32LE(1, 32); header.writeUInt32LE(1, 36); header.writeUInt32LE(1, 40); header.writeUInt32LE(mipmaps, 44);
  return new Uint8Array(Buffer.concat([header, Buffer.from(payload)]));
}
