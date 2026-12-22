import type { PackedImage } from "./frame";

const RETINA_SCALE = 2;
const NUMBER = /-?[\d.]+(?:e[+-]?\d+)?/gi;

export interface AtlasEntry {
  /** The name as the atlas lists it. */
  readonly name: string;
  readonly aliases: readonly string[];
  /** The sheet's file name. */
  readonly sheet: string;
  readonly scale: number;
  readonly packed: PackedImage;
}

type Fields = Readonly<Record<string, unknown>>;
const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
function list(fields: Fields, key: string): readonly Fields[] {
  const value = fields[key];
  if (!Array.isArray(value)) throw new Error(`The texture atlas has no ${key}`);
  return value.filter(isFields);
}
function text(fields: Fields, key: string): string {
  const value = fields[key];
  if (typeof value !== "string") throw new Error(`The texture atlas has an entry without a ${key}`);
  return value;
}
/** The numbers of a value written like `{{1, 2}, {3, 4}}`. */
function numbers(fields: Fields, key: string, count: number): number[] {
  const values = (text(fields, key).match(NUMBER) ?? []).map(Number);
  if (values.length !== count) throw new Error(`The texture atlas has a malformed ${key}`);
  return values;
}
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
export const isRetinaName = (name: string): boolean => /@2x(?:~[^.]*)?(?:\.|$)/.test(name);

const RECT_NUMBERS = 4;
const PAIR_NUMBERS = 2;
interface Raw {
  readonly fields: Fields;
  readonly sheet: string;
  readonly rect: readonly number[];
  readonly source: readonly number[];
  readonly offset: readonly number[];
  readonly rotated: boolean;
}
function readImage(fields: Fields, sheet: string): Raw {
  return {
    fields,
    sheet,
    rect: numbers(fields, "textureRect", RECT_NUMBERS),
    source: numbers(fields, "spriteSourceSize", PAIR_NUMBERS),
    offset: numbers(fields, "spriteOffset", PAIR_NUMBERS),
    rotated: Boolean(fields["textureRotated"]),
  };
}
/** The trimmed size before rotation: a rotated image's rect is written as it lies in the sheet. */
function trimmedSize({ rect, rotated }: Raw): [number, number] {
  const [, , width = 0, height = 0] = rect;
  return rotated ? [height, width] : [width, height];
}
/** The list measures offsets from the full image's bottom left corner. */
function pack(raw: Raw): PackedImage {
  const [x = 0, y = 0] = raw.rect,
    [width = 0, height = 0] = raw.source,
    [dx = 0, dy = 0] = raw.offset;
  const [trimmedWidth, trimmedHeight] = trimmedSize(raw);
  return {
    width,
    height,
    x,
    y,
    trimmedWidth,
    trimmedHeight,
    offsetX: dx,
    offsetY: height - trimmedHeight - dy,
    rotated: raw.rotated,
  };
}

/** The images listed by a compiled atlas's property list. */
export function parseAtlas(plist: unknown): AtlasEntry[] {
  if (!isFields(plist)) throw new Error("The texture atlas is not a dictionary");
  const images = list(plist, "images").flatMap((sheet) =>
    list(sheet, "subimages").map((fields) => readImage(fields, text(sheet, "path"))),
  );
  return images.map((raw) => {
    const name = text(raw.fields, "name");
    return {
      name,
      aliases: strings(raw.fields["aliases"]),
      sheet: raw.sheet,
      scale: isRetinaName(name) || isRetinaName(raw.sheet) ? RETINA_SCALE : 1,
      packed: pack(raw),
    };
  });
}

/** The name without its extension and its scale and device modifiers. */
const baseName = (name: string): string =>
  name.replace(/\.(?:png|jpe?g)$/i, "").replace(/(?:@2x)?(?:~(?:iphone|ipad))?$/, "");
/** The name an app sees, without the scale. */
export const displayName = (name: string): string => name.replace("@2x", "");
/** The entry for an image name, at the highest scale for an iPhone. */
export function findEntry(entries: readonly AtlasEntry[], name: string): AtlasEntry | undefined {
  const wanted = baseName(name);
  let best: AtlasEntry | undefined;
  for (const entry of entries) {
    if (![entry.name, ...entry.aliases].some((each) => baseName(each) === wanted)) continue;
    if (/~ipad(?:\.|$)/.test(entry.name)) continue;
    if (!best || entry.scale > best.scale) best = entry;
  }
  return best;
}
