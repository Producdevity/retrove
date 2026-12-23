import {encodeBinaryPlist} from '../../../src/runtime/ios/foundation/archives/plist-writer.ts';
import {Database} from '../../../src/runtime/ios/coredata/store/database.ts';
import {loadSqlite} from '../../../src/runtime/sqlite/engine.ts';

export const databaseOf = async (image = new Uint8Array()) => Database.inMemory(await loadSqlite(), image);

/** A database file made by running `statements`; each is SQL or [SQL, values]. */
export async function databaseFile(statements, start) {
  const db = await databaseOf(start);
  try {
    for (const statement of statements) { const [sql, values] = [statement].flat(1).length > 1 ? statement : [[statement].flat()[0]]; db.all(sql, values); }
    return db.image().slice();
  } finally { db.close(); }
}
/** The tables every Core Data file has, naming `entities` as {name: [number, super, max]}. */
export const bookkeeping = (uuid, entities, metadata = {}) => [
  'CREATE TABLE Z_PRIMARYKEY (Z_ENT INTEGER PRIMARY KEY, Z_NAME VARCHAR, Z_SUPER INTEGER, Z_MAX INTEGER)',
  'CREATE TABLE Z_METADATA (Z_VERSION INTEGER PRIMARY KEY, Z_UUID VARCHAR(255), Z_PLIST BLOB)',
  ...Object.entries(entities).map(([name, [number, above, max]]) => ['INSERT INTO Z_PRIMARYKEY VALUES (?, ?, ?, ?)', [number, name, above, max]]),
  ['INSERT INTO Z_METADATA VALUES (1, ?, ?)', [uuid, encodeBinaryPlist({NSStoreType: 'SQLite', NSPersistenceFrameworkVersion: 479, NSStoreModelVersionHashesVersion: 3, NSStoreModelVersionHashes: {}, ...metadata})]],
];
const PAGE = 4096;
/** Swaps each word of a log's page checksum chain; here only to break it. */
export const logged = (log, {torn}) => { const copy = log.slice(); if (torn) copy[copy.length - 1] ^= 0xff; return copy; };

function checksum(view, from, to, [a, b]) {
  for (let at = from; at < to; at += 8) { a = (a + view.getUint32(at) + b) >>> 0; b = (b + view.getUint32(at + 4) + a) >>> 0; }
  return [a, b];
}
/** The same database as SQLite marks it while it keeps a log. */
export const logging = image => { const copy = image.slice(); copy[18] = copy[19] = 2; return copy; };
/** A write-ahead log that turns `before` into `after`, in big-endian checksums. */
export function writeLog(before, after) {
  const size = after[16] << 8 | after[17], pages = after.length / size, changed = [];
  for (let page = 0; page < pages; page++) { const bytes = after.subarray(page * size, (page + 1) * size), old = before.subarray(page * size, (page + 1) * size); if (old.length !== size || bytes.some((byte, i) => byte !== old[i])) changed.push([page + 1, bytes]); }
  const log = new Uint8Array(32 + changed.length * (24 + size)), view = new DataView(log.buffer);
  [0x377f0683, 3007000, size, 0, 0x1234, 0x5678].forEach((word, i) => view.setUint32(i * 4, word));
  let sum = checksum(view, 0, 24, [0, 0]);
  view.setUint32(24, sum[0]); view.setUint32(28, sum[1]);
  changed.forEach(([page, bytes], i) => {
    const at = 32 + i * (24 + size);
    view.setUint32(at, page); view.setUint32(at + 4, i === changed.length - 1 ? pages : 0);
    view.setUint32(at + 8, 0x1234); view.setUint32(at + 12, 0x5678);
    log.set(bytes, at + 24);
    sum = checksum(view, at + 24, at + 24 + size, checksum(view, at, at + 8, sum));
    view.setUint32(at + 16, sum[0]); view.setUint32(at + 20, sum[1]);
  });
  return log;
}
/** A shelf with books in Apple's layout: one record is still in the log, as after a crash. */
export async function appleLibrary() {
  const uuid = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';
  const bytes = await databaseFile([
    `PRAGMA page_size = ${PAGE}`,
    ...bookkeeping(uuid, {Book: [1, 0, 2], Shelf: [2, 0, 1]}),
    'CREATE TABLE ZBOOK ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZSHELF INTEGER, ZTITLE VARCHAR )',
    'CREATE TABLE ZSHELF ( Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, Z_OPT INTEGER, ZTITLE VARCHAR )',
    'CREATE INDEX ZBOOK_ZSHELF_INDEX ON ZBOOK (ZSHELF)',
    ['INSERT INTO ZSHELF VALUES (1, 2, 1, ?)', ['Novels']],
    ['INSERT INTO ZBOOK VALUES (1, 1, 1, 1, ?)', ['Dune']],
  ]);
  const later = await databaseFile([['INSERT INTO ZBOOK VALUES (2, 1, 1, 1, ?)', ['Emma']]], bytes);
  return {uuid, bytes: logging(bytes), log: writeLog(logging(bytes), logging(later))};
}
