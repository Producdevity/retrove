import type { Segment } from "../../graphics/core-graphics/paths";
import { fontMetrics } from "../../graphics/core-graphics/font-metrics";
import type { Face } from "../../graphics/core-text/faces";
import { CffOutlines } from "./cff-outlines";
import { GlyfOutlines } from "./glyf-outlines";
import { readable, TableReader } from "./reader";

const Name = {
  Count: 2,
  Strings: 4,
  Records: 6,
  RecordBytes: 12,
  Id: 6,
  Length: 8,
  Offset: 10,
  Windows: 3,
  Macintosh: 1,
} as const;
const Post = {
  Format: 0,
  UnderlinePosition: 8,
  UnderlineThickness: 10,
  Count: 32,
  Names: 34,
} as const;
const POST_NAMES = 0x20000;
const POST_STANDARD = 0x10000;
/** How many names every Macintosh font numbers alike, and where those of characters are. */
const STANDARD_NAMES = 258;
const Standard = { Space: 3, AfterAscii: 98, Last: 225 } as const;
const ASCII_SHIFT = 29;
const ROMAN_SHIFT = 30;
const Axis = {
  Offset: 4,
  Count: 8,
  Size: 10,
  Minimum: 4,
  Default: 8,
  Maximum: 12,
  Name: 18,
} as const;
const FIXED_ONE = 0x10000;
const Directory = { Count: 4, Records: 12, RecordBytes: 16 } as const;

/** The character of a standard Macintosh glyph number. */
function standardCharacter(index: number): number | undefined {
  if (index < Standard.Space || index > Standard.Last) return undefined;
  const byte = index + (index < Standard.AfterAscii ? ASCII_SHIFT : ROMAN_SHIFT);
  return new TextDecoder("macintosh").decode(Uint8Array.of(byte)).codePointAt(0);
}
const Feature = {
  Count: 4,
  Records: 12,
  RecordBytes: 12,
  Settings: 2,
  Offset: 4,
  Flags: 8,
  Name: 10,
} as const;
const FeatureFlag = { Exclusive: 0x8000, NamedDefault: 0x4000, Default: 0xff } as const;
const SETTING_BYTES = 4;
/** An Apple typography feature a font offers, with its settings. */
export interface FontFeature {
  readonly identifier: number;
  readonly name: string;
  readonly exclusive: boolean;
  readonly selectors: ReadonlyArray<{
    readonly identifier: number;
    readonly name: string;
    readonly standard: boolean;
  }>;
}
export interface VariationAxis {
  readonly identifier: number;
  readonly minimum: number;
  readonly standard: number;
  readonly maximum: number;
  readonly name: string;
}
/** Which character or name a glyph goes by. */
export type GlyphLabel = { readonly name: string } | { readonly character: number };

/** What CoreText reads from the file of a font beyond its metrics. */
export class FontFileReader {
  readonly #outlines: GlyfOutlines | CffOutlines | undefined;
  constructor(private readonly bytes: Uint8Array) {
    this.#outlines = readable(() => GlyfOutlines.open(bytes) ?? CffOutlines.open(bytes));
  }
  /** The outline of a glyph in font units; undefined when there is no such glyph. */
  outline(glyph: number): Segment[] | undefined {
    return readable(() => this.#outlines?.segments(glyph));
  }
  tags(): number[] {
    const { bytes } = this;
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return (
      readable(() =>
        Array.from({ length: data.getUint16(Directory.Count) }, (_, index) =>
          data.getUint32(Directory.Records + index * Directory.RecordBytes),
        ),
      ) ?? []
    );
  }
  /** One of the strings of the name table, in English where there is a choice. */
  name(id: number): string | undefined {
    const names = TableReader.open(this.bytes, "name");
    if (!names) return undefined;
    return readable(() => {
      const strings = names.u16(Name.Strings);
      for (let index = 0; index < names.u16(Name.Count); index++) {
        const record = Name.Records + index * Name.RecordBytes,
          platform = names.u16(record);
        if (names.u16(record + Name.Id) !== id) continue;
        const raw = names.bytes(
          strings + names.u16(record + Name.Offset),
          names.u16(record + Name.Length),
        );
        if (platform === Name.Windows) return new TextDecoder("utf-16be").decode(raw);
        if (platform === Name.Macintosh) return new TextDecoder("macintosh").decode(raw);
      }
      return undefined;
    });
  }
  /** The names in the post table by glyph; empty when the font leaves them out. */
  labels(): GlyphLabel[] {
    const post = TableReader.open(this.bytes, "post");
    if (!post) return [];
    const standard = (index: number): GlyphLabel => {
      const character = standardCharacter(index);
      return character === undefined ? { name: index ? "" : ".notdef" } : { character };
    };
    return (
      readable(() => {
        const format = post.u32(Post.Format);
        if (format === POST_STANDARD)
          return Array.from({ length: STANDARD_NAMES }, (_, index) => standard(index));
        if (format !== POST_NAMES) return [];
        const indices = Array.from({ length: post.u16(Post.Count) }, (_, glyph) =>
          post.u16(Post.Names + glyph * Uint16Array.BYTES_PER_ELEMENT),
        );
        const own = Math.max(0, ...indices.map((index) => index - STANDARD_NAMES + 1)),
          names: string[] = [];
        let at = Post.Names + indices.length * Uint16Array.BYTES_PER_ELEMENT;
        for (let index = 0; index < own; index++) {
          const length = post.u8(at);
          names.push(new TextDecoder("latin1").decode(post.bytes(at + 1, length)));
          at += 1 + length;
        }
        return indices.map((index) =>
          index < STANDARD_NAMES ? standard(index) : { name: names[index - STANDARD_NAMES] ?? "" },
        );
      }) ?? []
    );
  }
  /** Where the underline goes and how thick it is, in font units. */
  underline(): readonly [number, number] | undefined {
    const post = TableReader.open(this.bytes, "post");
    return (
      post &&
      readable(() => [post.i16(Post.UnderlinePosition), post.i16(Post.UnderlineThickness)] as const)
    );
  }
  axes(): VariationAxis[] {
    const table = TableReader.open(this.bytes, "fvar");
    if (!table) return [];
    const fixed = (at: number) => table.i32(at) / FIXED_ONE;
    return (
      readable(() =>
        Array.from({ length: table.u16(Axis.Count) }, (_, index) => {
          const at = table.u16(Axis.Offset) + index * table.u16(Axis.Size);
          return {
            identifier: table.u32(at),
            minimum: fixed(at + Axis.Minimum),
            standard: fixed(at + Axis.Default),
            maximum: fixed(at + Axis.Maximum),
            name: this.name(table.u16(at + Axis.Name)) ?? "",
          };
        }),
      ) ?? []
    );
  }
  features(): FontFeature[] {
    const table = TableReader.open(this.bytes, "feat");
    if (!table) return [];
    const feature = (at: number): FontFeature => {
      const settings = table.u32(at + Feature.Offset),
        flags = table.u16(at + Feature.Flags),
        standard = flags & FeatureFlag.NamedDefault ? flags & FeatureFlag.Default : 0;
      return {
        identifier: table.u16(at),
        name: this.name(table.u16(at + Feature.Name)) ?? "",
        exclusive: Boolean(flags & FeatureFlag.Exclusive),
        selectors: Array.from({ length: table.u16(at + Feature.Settings) }, (_, index) => {
          const setting = settings + index * SETTING_BYTES;
          return {
            identifier: table.u16(setting),
            name: this.name(table.u16(setting + Uint16Array.BYTES_PER_ELEMENT)) ?? "",
            standard: index === standard,
          };
        }),
      };
    };
    return (
      readable(() =>
        Array.from({ length: table.u16(Feature.Count) }, (_, index) =>
          feature(Feature.Records + index * Feature.RecordBytes),
        ),
      ) ?? []
    );
  }
  get slant(): number {
    return fontMetrics(this.bytes)?.italicAngle ?? 0;
  }
  get glyphCount(): number {
    return fontMetrics(this.bytes)?.glyphCount ?? 0;
  }
}
const readers = new WeakMap<Uint8Array, FontFileReader>();
/** The file of a face; undefined for the system's own, whose files are not here. */
export function fileOf({ bytes }: Pick<Face, "bytes">): FontFileReader | undefined {
  if (!bytes) return undefined;
  const reader = readers.get(bytes) ?? new FontFileReader(bytes);
  readers.set(bytes, reader);
  return reader;
}
