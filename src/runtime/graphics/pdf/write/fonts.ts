import { fontMetrics, glyphAdvances, NO_METRICS } from "../../core-graphics/font-metrics";
import type { InstalledFont } from "../../fonts/installed";
import { textBytes } from "../file/characters";
import type { PdfObject, PdfReference } from "../file/objects";
import type { PdfFile } from "./file";
import { array, dictionary, hexText, integer, name, numbers, real, string } from "./objects";
import { trueTypeSubset } from "./subset";

const PER_EM = 1000;
const FIRST_CODE = 32;
const LAST_CODE = 255;
const HEX = 16;
const CODE_DIGITS = 4;
const STEM = 80;
const Flag = { Fixed: 1, Serif: 2, Symbolic: 4, Latin: 32, Italic: 64 } as const;
const ITALIC_ANGLE = -12;
const UNKNOWN_BOX = [-PER_EM, -PER_EM, PER_EM + PER_EM, PER_EM + PER_EM];

/** A text as the codes of a font, and how far the font says it reaches, in thousandths of its size. */
export interface CodedText {
  readonly codes: string;
  readonly width: number;
}
export interface WrittenFont {
  readonly reference: PdfReference;
  /** Undefined when the font lacks one of the characters. */
  encode(text: string): CodedText | undefined;
  /** Stores the font once everything it draws is known. */
  finish(): void;
}

/** The styles of a family as its files are named, regular first and then bold, italic and both. */
const STANDARD = {
  monospace: ["Courier", "Courier-Bold", "Courier-Oblique", "Courier-BoldOblique"],
  serif: ["Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic"],
  "sans-serif": ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"],
} as const;
export type Generic = keyof typeof STANDARD;
export interface SystemLook {
  readonly generic: Generic;
  readonly bold: boolean;
  readonly italic: boolean;
}
const windowsCodes: ReadonlyMap<string, number> = new Map(
  Array.from(
    new TextDecoder("windows-1252").decode(
      Uint8Array.from({ length: LAST_CODE + 1 - FIRST_CODE }, (_, index) => index + FIRST_CODE),
    ),
    (character, index) => [character, index + FIRST_CODE] as const,
  ),
);

/** One of the fonts every reader has, spaced like the font the browser draws with. */
export class StandardFont implements WrittenFont {
  readonly reference: PdfReference;
  private readonly widths = new Map<number, number>();
  constructor(
    private readonly file: PdfFile,
    private readonly look: SystemLook,
    /** The width of a character in thousandths of the size. */
    private readonly measure: (character: string) => number,
  ) {
    this.reference = file.reserve();
  }
  encode(text: string): CodedText | undefined {
    const codes: number[] = [];
    let total = 0;
    for (const character of text) {
      const code = windowsCodes.get(character);
      if (code === undefined) return undefined;
      let width = this.widths.get(code);
      if (width === undefined) this.widths.set(code, (width = this.measure(character)));
      total += width;
      codes.push(code);
    }
    return { codes: `<${hexText(Uint8Array.from(codes))}>`, width: total };
  }
  finish(): void {
    const { generic, bold, italic } = this.look,
      base = name(STANDARD[generic][Number(bold) + Number(italic) + Number(italic)] ?? "Helvetica");
    const flags =
      Flag.Latin |
      (generic === "monospace" ? Flag.Fixed : 0) |
      (generic === "serif" ? Flag.Serif : 0) |
      (italic ? Flag.Italic : 0);
    const descriptor = this.file.add(
      dictionary({
        ...{ Type: name("FontDescriptor"), FontName: base, Flags: integer(flags) },
        ...describe(UNKNOWN_BOX, italic ? ITALIC_ANGLE : 0, PER_EM, 0),
      }),
    );
    this.file.set(
      this.reference,
      dictionary({
        ...{ Type: name("Font"), Subtype: name("Type1"), BaseFont: base },
        Encoding: name("WinAnsiEncoding"),
        ...{ FirstChar: integer(FIRST_CODE), LastChar: integer(LAST_CODE) },
        Widths: numbers(
          Array.from(
            { length: LAST_CODE + 1 - FIRST_CODE },
            (_, index) => this.widths.get(index + FIRST_CODE) ?? 0,
          ),
        ),
        FontDescriptor: descriptor,
      }),
    );
  }
}
const describe = (
  box: readonly number[],
  italicAngle: number,
  ascent: number,
  descent: number,
): Record<string, PdfObject> => ({
  FontBBox: numbers(box),
  ItalicAngle: real(italicAngle),
  Ascent: real(ascent),
  Descent: real(descent),
  CapHeight: real(ascent),
  StemV: integer(STEM),
});

const codeText = (value: number) => value.toString(HEX).padStart(CODE_DIGITS, "0");
const utf16Text = (text: string) =>
  Array.from({ length: text.length }, (_, index) => codeText(text.charCodeAt(index))).join("");
/** The CMap that lets readers find and copy text; a section holds a hundred lines at most. */
function unicodeMap(characters: ReadonlyMap<number, string>): Uint8Array {
  const lines = [...characters].map(([glyph, text]) => `<${codeText(glyph)}> <${utf16Text(text)}>`),
    sections: string[] = [];
  const most = 100;
  for (let at = 0; at < lines.length; at += most) {
    const part = lines.slice(at, at + most);
    sections.push(`${part.length} beginbfchar\n${part.join("\n")}\nendbfchar`);
  }
  return textBytes(
    [
      "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
      "/CMapName /Adobe-Identity-UCS def /CMapType 2 def",
      "1 begincodespacerange <0000> <ffff> endcodespacerange",
      ...sections,
      "endcmap CMapName currentdict /CMap defineresource pop end end",
    ].join("\n"),
  );
}
/** A subset's name starts with six letters that are the subset's own. */
function subsetName(postScript: string, number: number): string {
  const letters = 26,
    first = "A".charCodeAt(0);
  let rest = number,
    prefix = "";
  while (prefix.length < "ABCDEF".length) {
    prefix = String.fromCharCode(first + (rest % letters)) + prefix;
    rest = Math.floor(rest / letters);
  }
  return `${prefix}+${postScript.replaceAll(/[^\w-]/gu, "") || "Font"}`;
}

/** A font file of the app, stored with the glyphs the document uses. */
export class EmbeddedFont implements WrittenFont {
  readonly reference: PdfReference;
  private readonly used = new Map<number, string>();
  constructor(
    private readonly file: PdfFile,
    private readonly font: InstalledFont,
  ) {
    this.reference = file.reserve();
  }
  private advances(glyphs: readonly number[]): number[] {
    const { unitsPerEm } = this.font.face;
    return (glyphAdvances(this.font.bytes, glyphs) ?? glyphs.map(() => 0)).map(
      (advance) => (advance * PER_EM) / (unitsPerEm || 1),
    );
  }
  encode(text: string): CodedText | undefined {
    const characters = Array.from(text),
      glyphs = characters.map((character) =>
        this.font.face.glyphs.glyph(character.codePointAt(0) ?? 0),
      );
    if (glyphs.includes(0)) return undefined;
    glyphs.forEach((glyph, index) => {
      if (!this.used.has(glyph)) this.used.set(glyph, characters[index] ?? "");
    });
    return {
      codes: `<${glyphs.map(codeText).join("")}>`,
      width: this.advances(glyphs).reduce((total, advance) => total + advance, 0),
    };
  }
  finish(): void {
    const { file, font } = this,
      metrics = fontMetrics(font.bytes) ?? NO_METRICS,
      scale = PER_EM / (metrics.unitsPerEm || 1);
    const glyphs = [...this.used.keys()].toSorted((first, second) => first - second),
      subset = trueTypeSubset(font.bytes, glyphs),
      base = name(subsetName(font.face.postScript, this.reference.number));
    const program = subset
      ? { FontFile2: file.addStream(subset, { Length1: integer(subset.length) }) }
      : { FontFile3: file.addStream(font.bytes, { Subtype: name("OpenType") }) };
    const [x, y, width, height] = metrics.box;
    const descriptor = file.add(
      dictionary({
        ...{ Type: name("FontDescriptor"), FontName: base, Flags: integer(Flag.Symbolic) },
        ...describe(
          [x, y, x + width, y + height].map((value) => value * scale),
          metrics.italicAngle,
          metrics.ascent * scale,
          metrics.descent * scale,
        ),
        ...program,
      }),
    );
    const advances = this.advances(glyphs);
    const descendant = file.add(
      dictionary({
        Type: name("Font"),
        Subtype: name(subset ? "CIDFontType2" : "CIDFontType0"),
        BaseFont: base,
        CIDSystemInfo: dictionary({
          Registry: string(textBytes("Adobe")),
          Ordering: string(textBytes("Identity")),
          Supplement: integer(0),
        }),
        FontDescriptor: descriptor,
        W: array(
          glyphs.flatMap((glyph, index) => [integer(glyph), numbers([advances[index] ?? 0])]),
        ),
        ...(subset ? { CIDToGIDMap: name("Identity") } : {}),
      }),
    );
    file.set(
      this.reference,
      dictionary({
        ...{ Type: name("Font"), Subtype: name("Type0"), BaseFont: base },
        Encoding: name("Identity-H"),
        DescendantFonts: array([descendant]),
        ToUnicode: file.addStream(unicodeMap(this.used)),
      }),
    );
  }
}
