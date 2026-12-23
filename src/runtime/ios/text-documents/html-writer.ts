import { hexText } from "./colors";
import {
  Alignment,
  type DocumentRun,
  type ParagraphFormat,
  type RichDocument,
  type TextFormat,
} from "./model";

const ALIGNMENTS = new Map<number, string>([
  [Alignment.Left, "left"],
  [Alignment.Center, "center"],
  [Alignment.Right, "right"],
  [Alignment.Justified, "justify"],
]);
const ESCAPES: Readonly<Record<string, string>> = {
  ...{ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\u2028": "<br>" },
};
const escaped = (text: string): string =>
  text.replace(/[&<>"\u2028]/gu, (character) => ESCAPES[character] ?? character);
/** A paragraph keeps its spaces and tabs. */
const kept = (text: string): string =>
  escaped(text)
    .replace(/ (?= |$)|^ /gu, "\u00a0")
    .replace(/\t/gu, '<span class="Apple-tab-span" style="white-space:pre">\t</span>');
const pixels = (points: number): string => `${Number(points.toFixed(1))}px`;

function paragraphCss(style: ParagraphFormat): string {
  const { before, tailIndent, after, headIndent, firstIndent, minimumLineHeight } = style;
  const alignment = ALIGNMENTS.get(style.alignment);
  return [
    `margin: ${[before, Math.max(0, -tailIndent), after, headIndent].map(pixels).join(" ")}`,
    ...(firstIndent === headIndent ? [] : [`text-indent: ${pixels(firstIndent - headIndent)}`]),
    ...(alignment ? [`text-align: ${alignment}`] : []),
    ...(minimumLineHeight ? [`line-height: ${pixels(minimumLineHeight)}`] : []),
    ...(style.direction === 1 ? ["direction: rtl"] : []),
  ].join("; ");
}
function textCss(format: TextFormat): string {
  const { color, background, kern, rise } = format;
  const decorations = [format.underline && "underline", format.strike && "line-through"];
  const names = format.families.map((name) => `'${name.replace(/['\\]/gu, "")}'`);
  return [
    `font-family: ${names.join(", ")}`,
    `font-size: ${pixels(format.size)}`,
    `font-weight: ${format.bold ? "bold" : "normal"}`,
    `font-style: ${format.italic ? "italic" : "normal"}`,
    `text-decoration: ${decorations.filter(Boolean).join(" ") || "none"}`,
    ...(color ? [`color: ${hexText(color)}`] : []),
    ...(background ? [`background-color: ${hexText(background)}`] : []),
    ...(kern ? [`letter-spacing: ${pixels(kern)}`] : []),
    ...(rise ? [`vertical-align: ${rise > 0 ? "super" : "sub"}`] : []),
  ].join("; ");
}
/** Names the styles of one kind by the order in which they are first used. */
class StyleNames {
  readonly names = new Map<string, string>();
  constructor(readonly tag: string) {}
  get(css: string): string {
    const name = this.names.get(css) ?? `${this.tag.charAt(0)}${this.names.size + 1}`;
    this.names.set(css, name);
    return name;
  }
  rules(): string[] {
    return [...this.names].map(([css, name]) => `${this.tag}.${name} {${css}}`);
  }
}
interface Line {
  readonly paragraph: ParagraphFormat;
  readonly runs: DocumentRun[];
}
/** The paragraphs of a document, without the line ends between them. */
function linesOf(runs: RichDocument): Line[] {
  const lines: Line[] = [];
  let line: Line | undefined;
  for (const run of runs) {
    const parts = run.text.split(/[\n\u2029]/u);
    for (const [index, text] of parts.entries()) {
      if (index) line = undefined;
      if (!text && index && index === parts.length - 1) continue;
      if (!line) lines.push((line = { paragraph: run.paragraph, runs: [] }));
      if (text) line.runs.push({ ...run, text });
    }
  }
  return lines;
}

/** An HTML document, in UTF-8, with the text and formats of a document. */
export function writeHtml(document: RichDocument): string {
  const paragraphs = new StyleNames("p"),
    spans = new StyleNames("span");
  const body = linesOf(document).map(({ paragraph, runs }) => {
    const text = runs.map(({ text: own, format }) => {
      const span = `<span class="${spans.get(textCss(format))}">${kept(own)}</span>`;
      return format.link ? `<a href="${escaped(format.link)}">${span}</a>` : span;
    });
    return `<p class="${paragraphs.get(paragraphCss(paragraph))}">${text.join("") || "<br>"}</p>`;
  });
  return [
    '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">',
    "<html>",
    "<head>",
    '<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">',
    '<meta http-equiv="Content-Style-Type" content="text/css">',
    "<title></title>",
    '<style type="text/css">',
    ...paragraphs.rules(),
    ...spans.rules(),
    "</style>",
    "</head>",
    "<body>",
    ...body,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
