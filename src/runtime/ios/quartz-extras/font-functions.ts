import { fontName } from "../../graphics/core-graphics/font-metrics";
import { fontFile } from "../../graphics/core-graphics/font-imports";
import { tableContents, view } from "../../graphics/core-graphics/font-tables";
import { flattenPath } from "../../graphics/core-graphics/path-flatten";
import type { CGFont } from "../../graphics/core-graphics/text";
import { MACINTOSH_GLYPHS, nameCharacter } from "../../graphics/fonts/glyph-names";
import { cffNames } from "../../graphics/pdf/fonts/cff";
import { openTypeFont } from "../../graphics/pdf/fonts/program";
import { postNames } from "../../graphics/pdf/fonts/truetype";
import { floatBits, WORD_BYTES } from "../abi/scalars";
import type { FrameworkHost } from "../frameworks/framework";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";

const TAG_COUNT = 4;
const FIRST_TAG = 12;
const TAG_RECORD = 16;
/** Four letters as a table tag. */
const Tag = { CFF: 0x4346_4620, Variations: 0x6676_6172 } as const;
const Fvar = { Axes: 4, Count: 8, Size: 10 } as const;
const Axis = { Minimum: 4, Default: 8, Maximum: 12, Name: 18 } as const;
const FIXED_ONE = 0x1_0000;
const HALF = 0.5;
const HEX = 16;
const NAME_DIGITS = 4;
/** Letters that are little more than one upright stem. */
const STEMS = Array.from("lIH", (letter) => letter.charCodeAt(0));

export const AxisKey = {
  Name: "kCGFontVariationAxisName",
  Minimum: "kCGFontVariationAxisMinValue",
  Maximum: "kCGFontVariationAxisMaxValue",
  Default: "kCGFontVariationAxisDefaultValue",
} as const;
interface VariationAxis {
  readonly name: string;
  readonly minimum: number;
  readonly maximum: number;
  readonly standard: number;
}

function tableTags(bytes: Uint8Array): number[] {
  const data = view(bytes);
  return Array.from({ length: data.getUint16(TAG_COUNT) }, (_, index) =>
    data.getUint32(FIRST_TAG + index * TAG_RECORD),
  );
}
/** The axes of a variable font; undefined for any other. */
export function variationAxes(bytes: Uint8Array): VariationAxis[] | undefined {
  const table = tableContents(bytes, Tag.Variations);
  if (!table) return undefined;
  try {
    const data = view(table),
      first = data.getUint16(Fvar.Axes),
      size = data.getUint16(Fvar.Size);
    return Array.from({ length: data.getUint16(Fvar.Count) }, (_, index) => {
      const at = first + index * size,
        fixed = (offset: number) => data.getInt32(at + offset) / FIXED_ONE;
      return {
        name: fontName(bytes, data.getUint16(at + Axis.Name)) ?? "",
        minimum: fixed(Axis.Minimum),
        maximum: fixed(Axis.Maximum),
        standard: fixed(Axis.Default),
      };
    });
  } catch {
    return undefined;
  }
}
/** The width of the first stem halfway up a letter, in font units. */
function stemWidth(bytes: Uint8Array, unitsPerEm: number): number {
  const font = openTypeFont(bytes)?.font;
  for (const letter of STEMS) {
    const glyph = font?.character(letter),
      lines = glyph ? flattenPath(font?.outline(glyph) ?? []) : [];
    const heights = lines.flatMap(({ points }) => points.map(([, y]) => y));
    if (!heights.length) continue;
    const middle = (Math.min(...heights) + Math.max(...heights)) * HALF;
    const [left, right] = lines
      .flatMap(({ points }) =>
        points.flatMap(([x, y], index) => {
          const [nextX, nextY] = points[(index + 1) % points.length] ?? [x, y];
          return y <= middle === nextY <= middle
            ? []
            : [x + ((middle - y) / (nextY - y)) * (nextX - x)];
        }),
      )
      .toSorted((one, other) => one - other);
    if (left !== undefined && right !== undefined) return (right - left) * unitsPerEm;
  }
  return 0;
}

function glyphNames(bytes: Uint8Array): readonly string[] | undefined {
  const compact = tableContents(bytes, Tag.CFF);
  return compact ? cffNames(compact) : postNames(bytes);
}
/** The system's glyphs are numbered by their characters, whose names are the usual ones. */
function characterName(character: number): string {
  return (
    MACINTOSH_GLYPHS.find((name) => nameCharacter(name) === character) ??
    `uni${character.toString(HEX).toUpperCase().padStart(NAME_DIGITS, "0")}`
  );
}

/** The CGFont functions few apps use: tables, variations, glyph names and the stem width. */
export function fontFunctions({ core, foundation }: FrameworkHost): GuestFunctions {
  const parts = () => core.ownership.coreGraphics?.parts;
  const font = (args: GuestArguments): CGFont | undefined => parts()?.font(args(0));
  const create = (value: unknown) => parts()?.objects.objc.imageIo?.create(value) ?? 0;
  const text = (pointer: number) =>
    pointer ? (parts()?.objects.objc.stringText(pointer) ?? "") : "";
  const axes = (args: GuestArguments) => {
    const bytes = font(args)?.face.bytes;
    return bytes && variationAxes(bytes);
  };
  /** An array of plain words, as the tags are. */
  const words = (values: readonly number[]): unknown => {
    const { heap } = core.guest,
      address = heap.zero(Math.max(1, values.length) * WORD_BYTES);
    values.forEach((value, index) => core.memory.write(address + index * WORD_BYTES, value));
    try {
      return foundation.cf.funcs._CFArrayCreate?.(
        (index) => [0, address, values.length][index] ?? 0,
      );
    } finally {
      heap.free(address);
    }
  };
  return {
    _CGFontCopyTableTags: (args) => {
      const face = font(args)?.face;
      return face ? words(tableTags(fontFile(face, "CGFontCopyTableTags"))) : 0;
    },
    _CGFontGetStemV: (args) => {
      const face = font(args)?.face;
      return floatBits(face ? stemWidth(fontFile(face, "CGFontGetStemV"), face.unitsPerEm) : 0);
    },
    _CGFontCopyGlyphNameForGlyph: (args) => {
      const face = font(args)?.face,
        glyph = args(1);
      if (!face?.glyphs.has(glyph)) return 0;
      const name = face.bytes ? glyphNames(face.bytes)?.[glyph] : characterName(glyph);
      return name ? create(name) : 0;
    },
    _CGFontGetGlyphWithGlyphName: (args) => {
      const face = font(args)?.face,
        name = text(args(1));
      if (!face || !name) return 0;
      if (face.bytes) return Math.max(0, glyphNames(face.bytes)?.indexOf(name) ?? 0);
      const character = nameCharacter(name);
      return character === undefined ? 0 : face.glyphs.glyph(character);
    },
    _CGFontCopyVariationAxes: (args) => {
      const found = axes(args);
      return found
        ? create(
            found.map(({ name, minimum, maximum, standard }) => ({
              [AxisKey.Name]: name,
              [AxisKey.Minimum]: minimum,
              [AxisKey.Maximum]: maximum,
              [AxisKey.Default]: standard,
            })),
          )
        : 0;
    },
    _CGFontCopyVariations: (args) => {
      const found = axes(args);
      return found
        ? create(Object.fromEntries(found.map(({ name, standard }) => [name, standard])))
        : 0;
    },
    _CGFontCreateCopyWithVariations: (args) => {
      const original = font(args),
        host = parts()?.objects.objc.imageIo;
      if (!original || !host) return 0;
      const wanted = new Map(args(1) ? host.entries(args(1)) : []);
      const changed = (axes(args) ?? []).some(({ name, standard }) => {
        const pointer = wanted.get(name),
          value = pointer === undefined ? standard : host.value(pointer);
        return typeof value === "number" && value !== standard;
      });
      // The browser draws a font file one way only, so any other shape cannot be had.
      return changed ? 0 : (parts()?.addFont(original) ?? 0);
    },
  };
}
