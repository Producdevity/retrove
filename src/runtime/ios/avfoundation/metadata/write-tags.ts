import { bytesView } from "../../../audio/files/audio-file-format";
import { box, fullBox, halves, joinBytes, text, words } from "../container/writing/boxes";
import type { MovieKind } from "../container/writing/movie-file";
import names from "../symbols/metadata-names.json";
import { QUICKTIME } from "../symbols/exported";
import { boxName, DataType } from "./movie-tags";
import { commonKey, KeySpace } from "./tags";
import type { Tag, TagValue } from "./tags";

const HANDLER_WORDS = 3;
const WORD_BYTES = 4;
const DOUBLE_BYTES = 8;
/** The language code for "not said". */
const UNDETERMINED = 0x55c4;
const NUMBER_ITEMS: Readonly<Record<string, typeof Uint8Array | typeof Uint16Array>> = {
  tmpo: Uint16Array,
  cpil: Uint8Array,
  rtng: Uint8Array,
};
/** Tells pictures apart by how they start. */
const Picture = { Jpeg: 13, Png: 14 } as const;
const JPEG_START = 0xff;
const PNG_START = 0x89;

/** The key that a format uses for a common key, by format and common key. */
const SPELLINGS: Readonly<Record<string, ReadonlyMap<string, string>>> = {
  [KeySpace.iTunes]: spellings(KeySpace.iTunes, Object.values(names.AVMetadataiTunesMetadataKey)),
  [KeySpace.QuickTimeMetadata]: spellings(
    KeySpace.QuickTimeMetadata,
    Object.values(names.AVMetadataQuickTimeMetadataKey).map((key) => `${QUICKTIME}${key}`),
  ),
};
function spellings(keySpace: string, keys: readonly string[]): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const key of keys) {
    const common = commonKey(keySpace, key);
    if (common && !found.has(common)) found.set(common, key);
  }
  return found;
}

/** A number in the fewest bytes that iTunes accepts for its item. */
function numberData(key: string, value: number): { type: number; bytes: Uint8Array } {
  if (Number.isInteger(value)) {
    const bytes = words(value);
    return { type: DataType.Signed, bytes: bytes.subarray(WORD_BYTES - wordBytes(key)) };
  }
  const bytes = new Uint8Array(DOUBLE_BYTES);
  bytesView(bytes).setFloat64(0, value);
  return { type: DataType.Double, bytes };
}
const wordBytes = (key: string): number => NUMBER_ITEMS[key]?.BYTES_PER_ELEMENT ?? WORD_BYTES;

function dataBox(key: string, value: TagValue): Uint8Array {
  const plain = typeof value === "object" && "data" in value ? value.data : value;
  if (typeof plain === "string") return box("data", words(DataType.Utf8, 0), text(plain));
  if (typeof plain === "number") {
    const { type, bytes } = numberData(key, plain);
    return box("data", words(type, 0), bytes);
  }
  const type =
    plain[0] === PNG_START ? Picture.Png : plain[0] === JPEG_START ? Picture.Jpeg : DataType.Binary;
  return box("data", words(type, 0), plain);
}
const handler = (type: string, maker = ""): Uint8Array =>
  fullBox(
    "hdlr",
    {},
    words(0),
    text(type),
    maker ? text(maker) : words(0),
    words(...Array.from({ length: HANDLER_WORDS - 1 }, () => 0)),
    new Uint8Array(1),
  );

const itunesBoxes = (tags: readonly Tag[]): Uint8Array[] =>
  tags.length
    ? [
        fullBox(
          "meta",
          {},
          handler("mdir", "appl"),
          box("ilst", ...tags.map(({ key, value }) => codeBox(key, dataBox(key, value)))),
        ),
      ]
    : [];
/** A box whose name may hold a copyright sign, which is one byte there. */
function codeBox(key: string, content: Uint8Array): Uint8Array {
  const made = box("    ", content);
  made.set(
    Array.from({ length: WORD_BYTES }, (_, index) => boxName(key).charCodeAt(index)),
    WORD_BYTES,
  );
  return made;
}
const quickTimeBoxes = (tags: readonly Tag[]): Uint8Array[] =>
  tags.length
    ? [
        box(
          "meta",
          handler("mdta"),
          fullBox("keys", {}, words(tags.length), ...tags.map(({ key }) => box("mdta", text(key)))),
          box(
            "ilst",
            ...tags.map(({ key, value }, index) => {
              const content = dataBox(key, value);
              return joinBytes([
                words(content.length + WORD_BYTES + WORD_BYTES, index + 1),
                content,
              ]);
            }),
          ),
        ),
      ]
    : [];
const userBoxes = (tags: readonly Tag[]): Uint8Array[] =>
  tags.flatMap(({ key, value }) => {
    if (typeof value !== "string") return [];
    const bytes = text(value);
    return [codeBox(key, joinBytes([halves(bytes.length, UNDETERMINED), bytes]))];
  });

const CODE = /^[\0-\xff]{4}$/;
/** The boxes for the end of a movie box; items that the kind of file cannot hold are left out. */
export function tagBoxes(tags: readonly Tag[], kind: MovieKind): Uint8Array[] {
  const usual = kind === "movie" ? KeySpace.QuickTimeMetadata : KeySpace.iTunes,
    spelled = tags.flatMap((found): Tag[] => {
      const { keySpace, key } = found;
      if (keySpace === usual || (keySpace !== KeySpace.Common && kind === "movie")) return [found];
      const common = commonKey(keySpace, key),
        known = common && SPELLINGS[usual]?.get(common);
      return known ? [{ ...found, keySpace: usual, key: known }] : [];
    }),
    of = (space: string, coded = true) =>
      spelled.filter(({ keySpace, key }) => keySpace === space && (!coded || CODE.test(key))),
    user = [...userBoxes(of(KeySpace.QuickTimeUserData)), ...itunesBoxes(of(KeySpace.iTunes))];
  return [
    ...quickTimeBoxes(of(KeySpace.QuickTimeMetadata, false)),
    ...(user.length ? [box("udta", ...user)] : []),
  ];
}
