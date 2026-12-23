import { bytesView, fourText, tag } from "../../../audio/files/audio-file-format";
import { boxAt, boxesIn } from "../../../audio/files/packets/mp4-boxes";
import type { Box } from "../../../audio/files/packets/mp4-boxes";
import { KeySpace } from "./tags";
import type { Tag, TagValue } from "./tags";

const COPYRIGHT_SIGN = "\u00a9";
const VERSION_BYTES = 4;
const WORD_BYTES = 4;
const ENTRIES_AT = 8;
/** How the data of an item is stored. */
export const DataType = {
  Binary: 0,
  Utf8: 1,
  Utf16: 2,
  Signed: 21,
  Unsigned: 22,
  Float: 23,
  Double: 24,
} as const;
const DATA_AT = 8;
const TYPE_BITS = 0xffffff;
const HALF_BYTES = 2;
const BYTE_BITS = 8;
const BYTE_VALUES = 256;
/** iTunes items that are numbers although they say to be binary. */
const NUMBERS: ReadonlySet<string> = new Set(["tmpo", "cpil", "rtng", "pgap", "stik"]);
const LANGUAGE_BASE = 0x60;
const LETTER_BITS = 5;
const LETTER_MASK = 0x1f;
/** Language codes below this are numbers of Macintosh languages. */
const PACKED_FROM = 0x400;

const utf8 = new TextDecoder(),
  utf16 = new TextDecoder("utf-16be");
export const plainKey = (name: string): string => name.replace(COPYRIGHT_SIGN, "@");
export const boxName = (key: string): string => key.replace("@", COPYRIGHT_SIGN);

function dataValue(box: Uint8Array | undefined, key: string): TagValue | undefined {
  if (!box || box.length < DATA_AT) return undefined;
  const type = bytesView(box).getUint32(0) & TYPE_BITS,
    data = box.subarray(DATA_AT),
    view = bytesView(data),
    bits = data.length * BYTE_BITS;
  const whole = (): number => data.reduce((total, byte) => total * BYTE_VALUES + byte, 0);
  switch (type) {
    case DataType.Utf8:
      return utf8.decode(data);
    case DataType.Utf16:
      return utf16.decode(data);
    case DataType.Signed:
      return data.length && data.length <= VERSION_BYTES
        ? Number(BigInt.asIntN(bits, BigInt(whole())))
        : data.slice();
    case DataType.Unsigned:
      return whole();
    case DataType.Float:
      return data.length >= WORD_BYTES ? view.getFloat32(0) : undefined;
    case DataType.Double:
      return data.length >= ENTRIES_AT ? view.getFloat64(0) : undefined;
    default:
      return type === DataType.Binary && NUMBERS.has(key) ? whole() : data.slice();
  }
}

function itunesTag({ name, body }: Box): Tag | undefined {
  const key = plainKey(name),
    value = dataValue(boxAt(body, "data"), key);
  if (value === undefined) return undefined;
  if (name !== "----") return { keySpace: KeySpace.iTunes, key, value };
  const part = (from: string) =>
    utf8.decode((boxAt(body, from) ?? new Uint8Array()).subarray(VERSION_BYTES));
  return { keySpace: KeySpace.iTunes, key: `${part("mean")}.${part("name")}`, value };
}

/** The names that the items of QuickTime metadata refer to, from one on. */
function keyNames(meta: Uint8Array): string[] {
  const keys = boxAt(meta, "keys");
  return keys ? boxesIn(keys.subarray(ENTRIES_AT)).map(({ body }) => utf8.decode(body)) : [];
}
/** Items of a "meta" box, whose content has a version in MPEG-4 files only. */
function metaTags(meta: Uint8Array): Tag[] {
  const versioned = fourText(meta, WORD_BYTES) !== "hdlr",
    content = versioned ? meta.subarray(VERSION_BYTES) : meta,
    items = boxesIn(boxAt(content, "ilst") ?? new Uint8Array()),
    names = keyNames(content);
  return items.flatMap((item) => {
    if (!names.length) return itunesTag(item) ?? [];
    const index = tag(item.name),
      key = names[index - 1],
      value = key && dataValue(boxAt(item.body, "data"), key);
    return key && value !== undefined ? { keySpace: KeySpace.QuickTimeMetadata, key, value } : [];
  });
}

function languageOf(code: number): string | undefined {
  if (code < PACKED_FROM) return undefined;
  return [LETTER_BITS + LETTER_BITS, LETTER_BITS, 0]
    .map((shift) => String.fromCharCode(LANGUAGE_BASE + ((code >> shift) & LETTER_MASK)))
    .join("");
}
/** A text with its size and language in front, as QuickTime keeps it. */
function userDataTag({ name, body }: Box): Tag | undefined {
  if (!name.startsWith(COPYRIGHT_SIGN) || body.length < WORD_BYTES) return undefined;
  const view = bytesView(body),
    size = view.getUint16(0),
    language = view.getUint16(HALF_BYTES);
  if (WORD_BYTES + size > body.length) return undefined;
  const text = body.subarray(WORD_BYTES, WORD_BYTES + size);
  return {
    keySpace: KeySpace.QuickTimeUserData,
    key: plainKey(name),
    value: utf8.decode(text),
    language: languageOf(language),
  };
}

/** The metadata of a movie box. */
export function readMovieTags(movie: Uint8Array): Tag[] {
  const user = boxesIn(boxAt(movie, "udta") ?? new Uint8Array()),
    tags = user.flatMap((box) =>
      box.name === "meta" ? metaTags(box.body) : (userDataTag(box) ?? []),
    ),
    meta = boxAt(movie, "meta");
  return meta ? [...metaTags(meta), ...tags] : tags;
}
