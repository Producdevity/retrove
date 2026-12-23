/** The write-ahead log format: https://www.sqlite.org/fileformat2.html#walformat */
const WAL = { Header: 32, FrameHeader: 24, Magic: 0x377f0682 } as const;
const HeaderField = { Magic: 0, PageSize: 8, Salt: 16, Checksum: 24 } as const;
const FrameField = { Page: 0, Pages: 4, Salt: 8, Checksum: 16 } as const;
const WORD = 4;
const PAIR = 8;
/** Bytes 18 and 19 of a database hold the journal mode: 1 for a rollback journal, 2 for a log. */
const FormatField = { Write: 18, Read: 19 } as const;
const PAGES_FIELD = 28;
const ROLLBACK = 1;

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
/**
 * The database with the committed part of its write-ahead log applied, and marked as using a
 * rollback journal, which is how a database held in memory can be opened.
 */
export function withLog(database: Uint8Array, log: Uint8Array | undefined): Uint8Array {
  const committed = log && committedPages(log);
  const image = new Uint8Array(committed ? committed.pages * committed.pageSize : database.length);
  image.set(database.subarray(0, image.length));
  if (committed) {
    for (const [page, bytes] of committed.content)
      if (page <= committed.pages) image.set(bytes, (page - 1) * committed.pageSize);
    viewOf(image).setUint32(PAGES_FIELD, committed.pages);
  }
  if (image.length) for (const field of Object.values(FormatField)) image[field] = ROLLBACK;
  return image;
}
