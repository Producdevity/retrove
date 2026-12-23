/** The write-ahead log format: https://www.sqlite.org/fileformat2.html#walformat */
const WAL = { Header: 32, FrameHeader: 24, Magic: 0x377f0682 } as const;
const HeaderField = { Magic: 0, PageSize: 8, Salt: 16, Checksum: 24 } as const;
const FrameField = { Page: 0, Pages: 4, Salt: 8, Checksum: 16 } as const;
/** Bytes 18 and 19 of a database hold its journal mode: 1 for a rollback journal, 2 for a log. */
export const Format = { Write: 18, Read: 19, Rollback: 1, Log: 2 } as const;
const WORD = 4;
const PAIR = 8;
const PAGES_FIELD = 28;

type Sum = readonly [number, number];
function checksum(view: DataView, from: number, to: number, start: Sum, little: boolean): Sum {
  let [first, second] = start;
  for (let at = from; at < to; at += PAIR) {
    first = (first + view.getUint32(at, little) + second) >>> 0;
    second = (second + view.getUint32(at + WORD, little) + first) >>> 0;
  }
  return [first, second];
}
const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

interface Committed {
  readonly pageSize: number;
  readonly pages: number;
  /** The newest committed copy of each page. */
  readonly content: ReadonlyMap<number, Uint8Array>;
}
function committedPages(log: Uint8Array): Committed | undefined {
  if (log.length < WAL.Header) return undefined;
  const view = viewOf(log),
    magic = view.getUint32(HeaderField.Magic);
  if ((magic & ~1) !== WAL.Magic) return undefined;
  const little = !(magic & 1),
    pageSize = view.getUint32(HeaderField.PageSize),
    salts = [view.getUint32(HeaderField.Salt), view.getUint32(HeaderField.Salt + WORD)];
  const matches = (sum: Sum, at: number) =>
    sum[0] === view.getUint32(at) && sum[1] === view.getUint32(at + WORD);
  let sum = checksum(view, 0, HeaderField.Checksum, [0, 0], little),
    pages = 0;
  if (!pageSize || !matches(sum, HeaderField.Checksum)) return undefined;
  const pending = new Map<number, Uint8Array>(),
    content = new Map<number, Uint8Array>(),
    size = WAL.FrameHeader + pageSize;
  for (let at: number = WAL.Header; at + size <= log.length; at += size) {
    if (view.getUint32(at + FrameField.Salt) !== salts[0]) break;
    if (view.getUint32(at + FrameField.Salt + WORD) !== salts[1]) break;
    sum = checksum(view, at, at + FrameField.Salt, sum, little);
    sum = checksum(view, at + WAL.FrameHeader, at + size, sum, little);
    if (!matches(sum, at + FrameField.Checksum)) break;
    pending.set(
      view.getUint32(at + FrameField.Page),
      log.subarray(at + WAL.FrameHeader, at + size),
    );
    const total = view.getUint32(at + FrameField.Pages);
    if (!total) continue;
    pages = total;
    for (const [page, bytes] of pending) content.set(page, bytes);
    pending.clear();
  }
  return pages ? { pageSize, pages, content } : undefined;
}
export const usesLog = (database: Uint8Array): boolean => database[Format.Read] === Format.Log;
/** The database with the committed part of its write-ahead log applied. */
export function withLog(database: Uint8Array, log: Uint8Array): Uint8Array {
  const committed = committedPages(log);
  if (!committed) return database;
  const { pageSize, pages, content } = committed,
    image = new Uint8Array(pages * pageSize);
  image.set(database.subarray(0, image.length));
  for (const [page, bytes] of content) if (page <= pages) image.set(bytes, (page - 1) * pageSize);
  viewOf(image).setUint32(PAGES_FIELD, pages);
  return image;
}
