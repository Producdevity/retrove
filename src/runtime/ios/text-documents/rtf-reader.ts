import { DocumentBuilder, LINE_SEPARATOR, type RichDocument, type TextFormat } from "./model";
import {
  CHANGES,
  INITIAL,
  paragraphFormat,
  textFormat,
  type RtfState,
  type RtfTables,
} from "./rtf-state";
import { codePageOf, decodePage, rtfTokens } from "./rtf-tokens";

const CODE_UNITS = 0x1_0000;
const CHANNEL_MAX = 255;
/** Destinations with nothing to show. */
const SKIPPED = new Set(
  `stylesheet info pict object header headerl headerr headerf footer footerl footerr footerf
  footnote listtable listoverridetable generator xe tc themedata colorschememapping latentstyles
  datastore filetbl revtbl nonshppict comment annotation`.split(/\s+/u),
);
const CHARACTERS: Readonly<Record<string, string>> = {
  ...{ tab: "\t", line: LINE_SEPARATOR, page: "\f", emdash: "—", endash: "–", bullet: "•" },
  ...{ lquote: "‘", rquote: "’", ldblquote: "“", rdblquote: "”", emspace: "\u2003" },
  ...{ enspace: "\u2002", "~": "\u00a0", _: "\u2011", "-": "\u00ad" },
  ...{ "\\": "\\", "{": "{", "}": "}" },
};
/** A backslash before a line end ends the paragraph too. */
const PARAGRAPH_ENDS = new Set(["par", "sect", "cell", "row", "\n", "\r"]);

class RtfReader {
  readonly #builder = new DocumentBuilder();
  readonly #tables: RtfTables = { fonts: new Map(), colors: [] };
  readonly #groups: RtfState[] = [];
  #state = INITIAL;
  #page: number | undefined;
  /** The format of the current state, kept so that equal text stays in one run. */
  #format: TextFormat | undefined;
  #bytes: number[] = [];
  #skip = 0;
  #entry: { red: number; green: number; blue: number; set: boolean } | undefined;
  #instruction = "";
  #unknown = false;

  read(source: string): RichDocument {
    for (const token of rtfTokens(source)) {
      if (token.kind === "byte") {
        if (this.#skip) this.#skip--;
        else this.#bytes.push(token.byte);
        continue;
      }
      this.#flushBytes();
      if (token.kind === "text") this.#plain(token.text);
      else if (token.kind === "word") this.#word(token.word, token.value);
      else this.#group(token.kind === "open");
    }
    this.#flushBytes();
    this.#builder.end(paragraphFormat(this.#state));
    return this.#builder.runs;
  }

  #change(change: Partial<RtfState>): void {
    this.#state = { ...this.#state, ...change };
    this.#format = undefined;
  }
  #flushBytes(): void {
    if (!this.#bytes.length) return;
    const page = this.#tables.fonts.get(this.#state.font)?.page ?? this.#page;
    this.#text(decodePage(this.#bytes, page));
    this.#bytes = [];
  }
  /** Characters of the file, some of which only stand in for one that came before. */
  #plain(text: string): void {
    const skipped = Math.min(this.#skip, text.length);
    this.#skip -= skipped;
    this.#text(text.slice(skipped));
  }
  #text(text: string): void {
    const { destination, font, hidden } = this.#state;
    if (destination === "fonts") {
      const entry = this.#tables.fonts.get(font);
      if (entry) entry.name = (entry.name + text).replace(/;.*$/su, "").trimStart();
    } else if (destination === "colors") {
      for (const _ of text.matchAll(/;/gu)) this.#endColor();
    } else if (destination === "link") this.#instruction += text;
    else if (destination === "text" && !hidden) {
      this.#format ??= textFormat(this.#state, this.#tables);
      this.#builder.text(text, this.#format);
    }
  }
  #endColor(): void {
    const color = this.#entry;
    this.#tables.colors.push(
      color?.set
        ? [color.red / CHANNEL_MAX, color.green / CHANNEL_MAX, color.blue / CHANNEL_MAX, 1]
        : undefined,
    );
    this.#entry = undefined;
  }

  #group(opens: boolean): void {
    this.#skip = 0;
    this.#unknown = false;
    if (opens) {
      this.#groups.push(this.#state);
      return;
    }
    const ended = this.#state,
      outer = this.#groups.pop();
    if (!outer) return;
    // The end of the file ends its last paragraph.
    if (!this.#groups.length) this.#builder.end(paragraphFormat(ended));
    this.#state = outer;
    this.#format = undefined;
    if (ended.destination !== "link" || outer.destination === "link") return;
    const [, quoted, bare] = /HYPERLINK\s+(?:"([^"]*)"|(\S+))/u.exec(this.#instruction) ?? [];
    this.#instruction = "";
    // The text of the field comes in the next group inside the same one.
    this.#change({ link: quoted ?? bare });
  }
  #word(word: string, value: number | undefined): void {
    const { destination } = this.#state,
      unknown = this.#unknown;
    this.#unknown = false;
    if (word === "*") this.#unknown = true;
    else if (word === "fonttbl") this.#change({ destination: "fonts" });
    else if (word === "colortbl") this.#change({ destination: "colors" });
    else if (word === "fldinst") this.#change({ destination: "link" });
    else if (SKIPPED.has(word) || (unknown && !CHANGES[word]))
      this.#change({ destination: "skipped" });
    else if (destination === "fonts") this.#fontWord(word, value);
    else if (destination === "colors") this.#colorWord(word, value ?? 0);
    else if (word === "ansicpg") this.#page = value;
    else if (word === "mac") this.#page = codePageOf(MAC_CHARSET);
    else if (word === "u") this.#unicode(value ?? 0);
    else if (this.#skip && CHARACTERS[word]) this.#skip--;
    else if (CHARACTERS[word]) this.#text(CHARACTERS[word]);
    else if (PARAGRAPH_ENDS.has(word)) this.#endParagraph();
    else {
      const change = CHANGES[word]?.(value, this.#state);
      if (change) this.#change(change);
    }
  }
  #unicode(value: number): void {
    this.#text(String.fromCharCode((value + CODE_UNITS) % CODE_UNITS));
    this.#skip = this.#state.substitutes;
  }
  #endParagraph(): void {
    if (this.#state.destination !== "text") return;
    this.#format ??= textFormat(this.#state, this.#tables);
    this.#builder.end(paragraphFormat(this.#state), this.#format);
  }
  #fontWord(word: string, value = 0): void {
    if (word === "f") {
      this.#change({ font: value });
      this.#tables.fonts.set(value, { name: "", page: undefined });
    } else if (word === "fcharset") {
      const entry = this.#tables.fonts.get(this.#state.font);
      if (entry) entry.page = codePageOf(value);
    }
  }
  #colorWord(word: string, value: number): void {
    if (word !== "red" && word !== "green" && word !== "blue") return;
    this.#entry ??= { red: 0, green: 0, blue: 0, set: true };
    this.#entry[word] = value;
  }
}
const MAC_CHARSET = 77;

export const isRtf = (source: string): boolean => /^\s*\{\\rtf/u.test(source);
/** Reads an RTF file given with one character per byte. */
export const readRtf = (source: string): RichDocument => new RtfReader().read(source);
