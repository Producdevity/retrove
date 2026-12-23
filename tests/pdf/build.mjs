import {deflateSync} from 'node:zlib';

export const latin = text => Uint8Array.from(text, c => c.charCodeAt(0));
export const join = parts => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const bytes = value => typeof value === 'string' ? latin(value) : value;
/** A stream object with its length filled in; `entries` goes into its dictionary. */
export const stream = (data, entries = '') => { const body = bytes(data); return join([latin(`<< /Length ${body.length} ${entries} >>\nstream\n`), body, latin('\nendstream')]); };
export const flate = (data, entries = '') => stream(deflateSync(bytes(data)), `/Filter /FlateDecode ${entries}`);

/** A file with these objects, numbered from 1, and a cross-reference table. Object 1 is the catalog. */
export function pdf(objects, trailer = '') {
  const parts = [latin('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')], offsets = [];
  let at = parts[0].length;
  objects.forEach((object, i) => {
    const part = join([latin(`${i + 1} 0 obj\n`), bytes(object), latin('\nendobj\n')]);
    offsets.push(at); parts.push(part); at += part.length;
  });
  const rows = offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  parts.push(latin(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${at}\n%%EOF\n`));
  return join(parts);
}
/** A one-page file with this content; `extra` objects are numbered from 5. */
export const pageFile = (content, {box = [0, 0, 20, 20], resources = '', extra = [], page = ''} = {}) => pdf([
  '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  `<< /Type /Page /Parent 2 0 R /MediaBox [${box.join(' ')}] /Contents 4 0 R /Resources << ${resources} >> ${page} >>`,
  flate(content), ...extra,
]);
/** The same page as a file of version 1.5, with its objects packed and a cross-reference stream. */
export function packedFile(content) {
  const packed = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 20 20] /Contents 4 0 R >>'];
  let offset = 0;
  const header = packed.map((text, i) => { const entry = `${i + 1} ${offset}`; offset += text.length + 1; return entry; }).join(' ') + ' ';
  const parts = [latin('%PDF-1.5\n')], place = [];
  const add = (number, body) => { place[number] = join(parts).length; parts.push(join([latin(`${number} 0 obj\n`), body, latin('\nendobj\n')])); };
  add(4, stream(content));
  add(5, flate(header + packed.join(' '), `/Type /ObjStm /N 3 /First ${header.length}`));
  const start = place[6] = join(parts).length;
  const rows = [[0, 0, 0], [2, 5, 0], [2, 5, 1], [2, 5, 2], [1, place[4], 0], [1, place[5], 0], [1, place[6], 0]].map(([type, value, extra]) => [type, value >> 8, value & 255, extra]);
  // Rows go through the PNG "up" predictor, as most writers store them.
  const predicted = rows.flatMap((row, i) => [2, ...row.map((byte, column) => (byte - (rows[i - 1]?.[column] ?? 0)) & 255)]);
  parts.push(join([latin('6 0 obj\n'), flate(Uint8Array.from(predicted), '/Type /XRef /Size 7 /W [1 2 1] /Root 1 0 R /DecodeParms << /Predictor 12 /Columns 4 >>'), latin(`\nendobj\nstartxref\n${start}\n%%EOF`)]));
  return join(parts);
}
