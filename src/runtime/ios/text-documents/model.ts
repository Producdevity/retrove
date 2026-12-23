import type { RGBA } from "../../graphics/core-graphics/colors/model";
import type { TabStop } from "../uikit/text/layout";

/** NSTextAlignment. */
export const Alignment = { Left: 0, Center: 1, Right: 2, Justified: 3, Natural: 4 } as const;
export const LINE_SEPARATOR = "\u2028";
export const ATTACHMENT = "\ufffc";

export interface TextFormat {
  /** Family or PostScript names, the one to try first at the front. */
  readonly families: readonly string[];
  readonly size: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly color?: RGBA | undefined;
  readonly background?: RGBA | undefined;
  readonly underline: boolean;
  readonly strike: boolean;
  readonly link?: string | undefined;
  /** How far the text is above its line's baseline. */
  readonly rise: number;
  readonly kern: number;
}
export interface ParagraphFormat {
  readonly alignment: number;
  readonly before: number;
  readonly after: number;
  readonly firstIndent: number;
  readonly headIndent: number;
  readonly tailIndent: number;
  readonly lineSpacing: number;
  readonly heightMultiple: number;
  readonly minimumLineHeight: number;
  readonly maximumLineHeight: number;
  /** NSWritingDirection, natural when left out. */
  readonly direction?: number | undefined;
  readonly tabs: readonly TabStop[];
}
export const PLAIN_PARAGRAPH: ParagraphFormat = {
  ...{ alignment: Alignment.Natural, before: 0, after: 0 },
  ...{ firstIndent: 0, headIndent: 0, tailIndent: 0, lineSpacing: 0, heightMultiple: 0 },
  ...{ minimumLineHeight: 0, maximumLineHeight: 0, tabs: [] },
};
/** An image inside the document. */
export interface EmbeddedImage {
  readonly data: Uint8Array;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}
export interface DocumentRun {
  text: string;
  readonly format: TextFormat;
  paragraph: ParagraphFormat;
  readonly image?: EmbeddedImage | undefined;
}
export type RichDocument = readonly DocumentRun[];

const sameFormat = (first: TextFormat, second: TextFormat): boolean =>
  first === second || JSON.stringify(first) === JSON.stringify(second);

/** Collects the text of a document, paragraph by paragraph. */
export class DocumentBuilder {
  readonly runs: DocumentRun[] = [];
  #start = 0;

  /** Whether the current paragraph has anything in it. */
  get open(): boolean {
    return this.runs.length > this.#start;
  }
  /** The last character of the current paragraph. */
  get last(): string {
    return this.open ? (this.runs.at(-1)?.text.at(-1) ?? "") : "";
  }
  text(text: string, format: TextFormat): void {
    if (!text) return;
    const last = this.open ? this.runs.at(-1) : undefined;
    if (last && sameFormat(last.format, format) && !last.image) last.text += text;
    else this.runs.push({ text, format, paragraph: PLAIN_PARAGRAPH });
  }
  image(image: EmbeddedImage, format: TextFormat): void {
    this.runs.push({ text: ATTACHMENT, format, paragraph: PLAIN_PARAGRAPH, image });
  }
  /** Takes a space off the end of the current paragraph. */
  trimSpace(): void {
    const last = this.open ? this.runs.at(-1) : undefined;
    if (!last?.text.endsWith(" ")) return;
    last.text = last.text.slice(0, -1);
    if (!last.text) this.runs.pop();
  }
  /** Ends the current paragraph, with a line break after it unless the document ends here. */
  end(paragraph: ParagraphFormat, mark?: TextFormat): void {
    if (mark) this.text("\n", mark);
    for (const run of this.runs.slice(this.#start)) run.paragraph = paragraph;
    this.#start = this.runs.length;
  }
}
