import type { RGBA } from "../../graphics/core-graphics/colors/model";
import { channelBytes } from "./colors";
import { Alignment, type DocumentRun, type ParagraphFormat, type RichDocument } from "./model";
import { DEFAULT_FAMILY, HALF, LINE_UNITS, TWIPS } from "./rtf-state";

const twips = (points: number): number => Math.round(points * TWIPS);
const ALIGNMENTS = new Map<number, string>([
  [Alignment.Left, "\\ql"],
  [Alignment.Center, "\\qc"],
  [Alignment.Right, "\\qr"],
  [Alignment.Justified, "\\qj"],
]);
const DIRECTIONS = ["\\ltrpar", "\\rtlpar"] as const;
const TABS = new Map<number, string>([
  [Alignment.Center, "\\tqc"],
  [Alignment.Right, "\\tqr"],
]);

function paragraphWords(style: ParagraphFormat): string {
  const { headIndent, firstIndent, tailIndent, minimumLineHeight, maximumLineHeight } = style;
  const exact = maximumLineHeight > 0 && maximumLineHeight === minimumLineHeight;
  const amounts: Array<readonly [string, number]> = [
    ["li", twips(headIndent)],
    ["fi", twips(firstIndent) - twips(headIndent)],
    ["ri", tailIndent < 0 ? twips(-tailIndent) : 0],
    ["sb", twips(style.before)],
    ["sa", twips(style.after)],
    ["slleading", twips(style.lineSpacing)],
  ];
  const height = style.heightMultiple
    ? `\\sl${Math.round(style.heightMultiple * LINE_UNITS)}\\slmult1`
    : minimumLineHeight
      ? `\\sl${twips(exact ? -minimumLineHeight : minimumLineHeight)}\\slmult0`
      : "";
  return [
    "\\pard",
    ...style.tabs.map(
      ({ location, alignment }) => `${TABS.get(alignment) ?? ""}\\tx${twips(location)}`,
    ),
    ...amounts.map(([word, amount]) => (amount ? `\\${word}${amount}` : "")),
    height,
    DIRECTIONS[style.direction ?? -1] ?? "",
    ALIGNMENTS.get(style.alignment) ?? "",
  ].join("");
}
const LAST_ASCII = 0x7e;
const SIGNED = 0x8000;
const UNITS = 0x1_0000;
/** Text with everything RTF has a meaning for escaped. */
function escaped(text: string): string {
  return Array.from({ length: text.length }, (_, index) => {
    const character = text.charAt(index),
      code = text.charCodeAt(index);
    if (character === "\n" || character === "\u2029") return "\\\n";
    if (character === "\u2028") return "\\line ";
    if (character === "\t") return "\t";
    if (/[\\{}]/u.test(character)) return `\\${character}`;
    if (code <= LAST_ASCII) return character;
    return `\\uc0\\u${code >= SIGNED ? code - UNITS : code} `;
  }).join("");
}

class RtfWriter {
  readonly #fonts: string[] = [];
  /** The first color is the one text has by itself. */
  readonly #colors: string[] = [""];

  #index(list: string[], value: string): number {
    const index = list.indexOf(value);
    return index >= 0 ? index : list.push(value) - 1;
  }
  #color(color: RGBA | undefined): number {
    if (!color) return 0;
    const [red, green, blue] = channelBytes(color);
    return this.#index(this.#colors, `\\red${red}\\green${green}\\blue${blue}`);
  }
  #run({ text, format }: DocumentRun): string {
    const { color, background, underline, strike, rise, kern, link } = format;
    const font = this.#index(this.#fonts, format.families[0] ?? DEFAULT_FAMILY);
    const words = [
      `\\f${font}\\fs${Math.round(format.size * HALF)}`,
      `\\b${Number(format.bold)}\\i${Number(format.italic)}`,
      `\\cf${this.#color(color)}\\cb${this.#color(background)}`,
      ...[underline ? "\\ul" : "\\ulnone", `\\strike${Number(strike)}`],
      `\\expndtw${twips(kern)}`,
      rise ? `\\${rise > 0 ? "up" : "dn"}${Math.round(Math.abs(rise) * HALF)}` : "\\up0",
    ];
    const body = `${words.join("")} ${escaped(text)}`;
    if (!link) return body;
    const target = escaped(link.replaceAll('"', "%22"));
    return `{\\field{\\*\\fldinst{HYPERLINK "${target}"}}{\\fldrslt ${body}}}`;
  }
  write(runs: RichDocument): string {
    let paragraph: ParagraphFormat | undefined;
    const body: string[] = [];
    for (const run of runs) {
      if (run.paragraph !== paragraph) body.push(paragraphWords(run.paragraph));
      paragraph = run.paragraph;
      body.push(this.#run(run));
    }
    const fonts = this.#fonts.map((name, index) => `\\f${index}\\fnil\\fcharset0 ${name};`);
    return [
      "{\\rtf1\\ansi\\ansicpg1252",
      `{\\fonttbl${fonts.join("")}}`,
      `{\\colortbl${this.#colors.map((color) => `${color};`).join("")}}`,
      `${body.join("\n")}}`,
    ].join("\n");
  }
}
/** An RTF file, in ASCII, with the text and formats of a document. */
export const writeRtf = (document: RichDocument): string => new RtfWriter().write(document);
