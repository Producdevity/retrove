import { readGlyphs } from "../../graphics/core-graphics/glyph-show";
import { transform, type Point, type Segment } from "../../graphics/core-graphics/paths";
import { tableContents } from "../../graphics/core-graphics/font-tables";
import type { Face } from "../../graphics/core-text/faces";
import { faceAdvances } from "../../graphics/fonts/measure";
import { UNDERLINE_OFFSET, UNDERLINE_THICKNESS } from "../../graphics/core-text/draw";
import type { CtFont } from "../../graphics/core-text/fonts";
import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import { DescriptorKey, SYMBOLIC_TRAIT } from "../uikit/font-attributes";
import { coveredRanges, wordsAt, type CoreTextExtras } from "./context";
import { fileOf, type FontFeature } from "./font-file";
import { faceNameFor, glyphName, namedGlyph } from "./font-names";
import { normalizedTraits, slantAngle } from "./font-traits";

const Arg = { Font: 0, Key: 1, Language: 2, Glyph: 1, Matrix: 2 } as const;
const Vertical = { Font: 0, Glyphs: 1, Output: 2, Count: 3 } as const;
const HALF = 0.5;
const AXIS_KEYS = {
  Identifier: "NSCTVariationAxisIdentifier",
  Minimum: "NSCTVariationAxisMinimumValue",
  Default: "NSCTVariationAxisDefaultValue",
  Maximum: "NSCTVariationAxisMaximumValue",
  Name: "NSCTVariationAxisName",
} as const;
const Attribute = {
  Characters: "NSCTFontCharacterSetAttribute",
  Url: "NSCTFontFileURLAttribute",
} as const;

function mapped(segment: Segment, map: (point: Point) => Point): Segment {
  switch (segment.op) {
    case "move":
    case "line":
      return { op: segment.op, to: map(segment.to) };
    case "quad":
      return { op: "quad", control: map(segment.control), to: map(segment.to) };
    case "curve":
      return {
        op: "curve",
        ...{ first: map(segment.first), second: map(segment.second), to: map(segment.to) },
      };
    default:
      return segment;
  }
}

/** The dictionary of a face's traits. */
export async function traitDictionary(
  { descriptors, service }: CoreTextExtras,
  face: Face,
): Promise<number> {
  const { weight, width, slant } = normalizedTraits(face);
  const symbolic = await descriptors.number("numberWithUnsignedInt:", face.traits);
  return service.retain(
    await descriptors.dictionary(
      new Map([
        [SYMBOLIC_TRAIT, symbolic],
        ["NSCTFontWeightTrait", await descriptors.size(weight)],
        ["NSCTFontProportionTrait", await descriptors.size(width)],
        ["NSCTFontSlantTrait", await descriptors.size(slant)],
      ]),
    ),
  );
}
/** An attribute of a font, owned by the caller, or 0. */
export async function fontAttribute(
  extras: CoreTextExtras,
  font: CtFont,
  key: string,
): Promise<number> {
  const { descriptors, service, access, send, loadClass } = extras,
    { face } = font;
  if (key === DescriptorKey.Size) return service.retain(await descriptors.size(font.size));
  if (key === DescriptorKey.Traits) return traitDictionary(extras, face);
  if (key === Attribute.Characters) return characterSet(extras, face);
  if (key === Attribute.Url) {
    const path = access()
      .platform.installed.all()
      .find((each) => each.face === face)?.path;
    if (!path) return 0;
    const url = await send(await loadClass("NSURL"), "fileURLWithPath:", service.string(path));
    return service.retain(url);
  }
  const text = new Map<string, string | undefined>([
    [DescriptorKey.Name, face.postScript],
    [DescriptorKey.Family, face.family],
    [DescriptorKey.Visible, face.fullName],
    [DescriptorKey.Face, faceNameFor(face, "CTFontSubFamilyName")],
  ]).get(key);
  return text === undefined ? 0 : service.retain(service.string(text));
}
async function characterSet(extras: CoreTextExtras, face: Face): Promise<number> {
  const { send, loadClass, service } = extras;
  const set = await send(await loadClass("NSMutableCharacterSet"), "alloc");
  const made = await send(set, "init");
  for (const [first, count] of coveredRanges(face))
    await service.send(made, "addCharactersInRange:", [first, count]);
  return made;
}

/** What CTFont tells about a font: names, attributes, tables and glyph outlines. */
export function fontQueries(extras: CoreTextExtras): GuestFunctions {
  const { service, descriptors, font } = extras;
  const owned = (text: string | undefined) =>
    text === undefined ? 0 : service.retain(service.string(text));
  /** Answers for the font in the first argument, 0 for anything that is not a font. */
  const query =
    <T>(answer: (font: CtFont, a: GuestArguments) => T) =>
    (a: GuestArguments): T | 0 => {
      const found = font(a(Arg.Font));
      return found ? answer(found, a) : 0;
    };
  const name = ({ face }: CtFont, a: GuestArguments) =>
    a(Arg.Key) ? faceNameFor(face, service.text(a(Arg.Key))) : undefined;
  const rule = (index: 0 | 1, standard: number) =>
    query(({ face, size, unitsPerEm }) => {
      const written = fileOf(face)?.underline()?.[index];
      return floatBits(written === undefined ? standard * size : (written * size) / unitsPerEm);
    });
  return {
    _CTFontCopyFontDescriptor: query(async ({ face, size }) =>
      service.retain(
        await descriptors.make(
          new Map([
            [DescriptorKey.Name, service.string(face.postScript)],
            [DescriptorKey.Size, await descriptors.size(size)],
          ]),
        ),
      ),
    ),
    _CTFontCopyAttribute: query((found, a) =>
      a(Arg.Key) ? fontAttribute(extras, found, service.text(a(Arg.Key))) : 0,
    ),
    _CTFontCopyTraits: query(({ face }) => traitDictionary(extras, face)),
    _CTFontCopyName: query((found, a) => owned(name(found, a))),
    _CTFontCopyLocalizedName: query((found, a) => {
      const text = name(found, a);
      if (a(Arg.Language))
        extras.write(a(Arg.Language), text === undefined ? 0 : (owned("en") ?? 0));
      return owned(text);
    }),
    _CTFontCopyCharacterSet: query(({ face }) => characterSet(extras, face)),
    _CTFontCopyNameForGlyph: query(({ face }, a) =>
      owned(glyphName(face, a(Arg.Glyph) & GLYPH_MASK)),
    ),
    _CTFontGetGlyphWithName: query(({ face }, a) =>
      a(Arg.Key) ? namedGlyph(face, service.text(a(Arg.Key))) : 0,
    ),
    _CTFontGetGlyphCount: query(
      ({ face }) =>
        fileOf(face)?.glyphCount ?? coveredRanges(face).reduce((sum, [, count]) => sum + count, 0),
    ),
    _CTFontGetSlantAngle: query(({ face }) => floatBits(slantAngle(face))),
    _CTFontGetStringEncoding: () => MAC_ROMAN,
    _CTFontGetUnderlinePosition: rule(0, -UNDERLINE_OFFSET),
    _CTFontGetUnderlineThickness: rule(1, UNDERLINE_THICKNESS),
    // Every glyph is one character, so no caret goes inside of one.
    _CTFontGetLigatureCaretPositions: () => 0,
    ...tableQueries(extras, query),
    ...glyphGeometry(extras, query),
  };
}
const GLYPH_MASK = 0xffff;
/** kCFStringEncodingMacRoman. */
const MAC_ROMAN = 0;

async function featureDictionary(
  { descriptors, service }: CoreTextExtras,
  { identifier, name, exclusive, selectors }: FontFeature,
): Promise<number> {
  const number = (value: number) => descriptors.number("numberWithInt:", value);
  const made: number[] = [];
  for (const selector of selectors)
    made.push(
      await descriptors.dictionary(
        new Map([
          ["CTFeatureSelectorIdentifier", await number(selector.identifier)],
          ["CTFeatureSelectorName", service.string(selector.name)],
          ...(selector.standard ? ([["CTFeatureSelectorDefault", await number(1)]] as const) : []),
        ]),
      ),
    );
  return descriptors.dictionary(
    new Map([
      ["CTFeatureTypeIdentifier", await number(identifier)],
      ["CTFeatureTypeName", service.string(name)],
      ["CTFeatureTypeSelectors", service.array(made)],
      ...(exclusive ? ([["CTFeatureTypeExclusive", await number(1)]] as const) : []),
    ]),
  );
}
type Query = <T>(answer: (font: CtFont, a: GuestArguments) => T) => (a: GuestArguments) => T | 0;
function tableQueries(extras: CoreTextExtras, query: Query): GuestFunctions {
  const { service, descriptors, access } = extras,
    { memory } = access().platform;
  return {
    _CTFontCopyAvailableTables: query(async ({ face }) => {
      const tags = fileOf(face)?.tags();
      if (!tags?.length) return 0;
      // The array holds the tags themselves, not objects.
      const values = memory.allocate(tags.length * WORD_BYTES);
      tags.forEach((tag, index) => extras.write(values + index * WORD_BYTES, tag));
      const array = Number(await extras.foundation("_CFArrayCreate", 0, values, tags.length, 0));
      memory.free(values);
      return array;
    }),
    _CTFontCopyTable: query(async ({ face }, a) => {
      const bytes = face.bytes && tableContents(face.bytes, a(Arg.Key));
      if (!bytes) return 0;
      const copy = memory.allocate(bytes.length || 1);
      memory.write(copy, bytes);
      const data = await extras.send(
        await extras.send(await extras.loadClass("NSData"), "alloc"),
        "initWithBytes:length:",
        copy,
        bytes.length,
      );
      memory.free(copy);
      return data;
    }),
    _CTFontCopyVariationAxes: query(async ({ face }) => {
      const axes = fileOf(face)?.axes() ?? [];
      if (!axes.length) return 0;
      const made: number[] = [];
      for (const axis of axes)
        made.push(
          await descriptors.dictionary(
            new Map([
              [
                AXIS_KEYS.Identifier,
                await descriptors.number("numberWithUnsignedInt:", axis.identifier),
              ],
              [AXIS_KEYS.Minimum, await descriptors.size(axis.minimum)],
              [AXIS_KEYS.Default, await descriptors.size(axis.standard)],
              [AXIS_KEYS.Maximum, await descriptors.size(axis.maximum)],
              [AXIS_KEYS.Name, service.string(axis.name)],
            ]),
          ),
        );
      return service.retain(service.array(made));
    }),
    _CTFontCopyFeatures: query(async ({ face }) => {
      const features = fileOf(face)?.features() ?? [];
      const made: number[] = [];
      for (const feature of features) made.push(await featureDictionary(extras, feature));
      return made.length ? service.retain(service.array(made)) : 0;
    }),
    // Fonts are always used as their files draw them, without settings of their own.
    _CTFontCopyFeatureSettings: () => 0,
    _CTFontCopyVariation: () => 0,
  };
}

function glyphGeometry(extras: CoreTextExtras, query: Query): GuestFunctions {
  const { graphics, access } = extras;
  return {
    _CTFontCreatePathForGlyph: query(({ face, size, unitsPerEm }, a) => {
      const outline = fileOf(face)?.outline(a(Arg.Glyph) & GLYPH_MASK);
      if (!outline?.length) return 0;
      const scale = size / (unitsPerEm || 1),
        floats = (address: number, count: number) =>
          wordsAt(extras, address, count).map(floatFromBits),
        { map } = transform({ floats }, a(Arg.Matrix));
      return graphics().createPath(
        outline.map((segment) => mapped(segment, ([x, y]) => map([x * scale, y * scale]))),
      );
    }),
    _CTFontGetVerticalTranslationsForGlyphs: query((font, a) => {
      const { memory, measurer } = access().platform;
      const glyphs = readGlyphs(
        { readBytes: (pointer, length) => memory.read(pointer, length) },
        a(Vertical.Glyphs),
        a(Vertical.Count),
      );
      glyphs.forEach((glyph, index) => {
        const advance = (faceAdvances(font.face, [glyph], measurer)?.[0] ?? 0) * font.size,
          at = a(Vertical.Output) + index * (WORD_BYTES + WORD_BYTES);
        extras.write(at, floatBits(-advance * HALF));
        extras.write(at + WORD_BYTES, floatBits(-font.ascent));
      });
    }),
  };
}
