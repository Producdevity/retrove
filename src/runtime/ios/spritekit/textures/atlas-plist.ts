import type { PackedImage } from "./frame";

const RETINA_SCALE = 2;
const HALF_SPAN = 2;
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
/** The trimmed size before rotation: a rect too large for the image is written as it was turned. */
function trimmedSize({ rect, source, rotated }: Raw): [number, number] {
  const [, , width = 0, height = 0] = rect,
    [fullWidth = 0, fullHeight = 0] = source;
  return rotated && (width > fullWidth || height > fullHeight) ? [height, width] : [width, height];
}
/**
 * Whether offsets run between the centers of the trimmed and full image, with y upwards, instead of
 * from the full image's top left corner. The format is undocumented, but a negative offset only
 * makes sense for the first and one beyond half of the trimmed margin only for the second.
 */
function offsetsFromCenter(images: readonly Raw[]): boolean {
  return images.some(({ offset }) => offset.some((value) => value < 0));
}
function pack(raw: Raw, centered: boolean): PackedImage {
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
    offsetX: centered ? (width - trimmedWidth) / HALF_SPAN + dx : dx,
    offsetY: centered ? (height - trimmedHeight) / HALF_SPAN - dy : dy,
    rotated: raw.rotated,
  };
}

/** The images listed by a compiled atlas's property list. */
export function parseAtlas(plist: unknown): AtlasEntry[] {
  if (!isFields(plist)) throw new Error("The texture atlas is not a dictionary");
  const images = list(plist, "images").flatMap((sheet) =>
    list(sheet, "subimages").map((fields) => readImage(fields, text(sheet, "path"))),
  );
  const centered = offsetsFromCenter(images);
  return images.map((raw) => {
    const name = text(raw.fields, "name");
    return {
      name,
      aliases: strings(raw.fields["aliases"]),
      sheet: raw.sheet,
      scale: isRetinaName(name) || isRetinaName(raw.sheet) ? RETINA_SCALE : 1,
      packed: pack(raw, centered),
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
