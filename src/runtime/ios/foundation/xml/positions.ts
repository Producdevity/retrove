import type { XMLEvent } from "./types";

const TOKENS =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:"[^"]*"|'[^']*'|\[[\s\S]*?\]|[^>"'[])*>|<\/[^>]*>|<(?:"[^"]*"|'[^']*'|[^>"'])*>|[^<]+/gu;
export interface XMLPosition {
  readonly line: number;
  readonly column: number;
}
type Kind = XMLEvent["kind"];

function kindOf(token: string): Kind | "doctype" {
  if (token.startsWith("<!--")) return "comment";
  if (token.startsWith("<![CDATA[")) return "cdata";
  if (token.startsWith("<!")) return "doctype";
  if (token.startsWith("<?")) return "instruction";
  if (token.startsWith("</")) return "end";
  return token.startsWith("<") ? "start" : "text";
}
/** Finds positions in a document, each from the last one, as apps ask at every element. */
export class XMLPositions {
  readonly #tokens: Iterator<RegExpMatchArray>;
  /** The events followed so far, and the end of the token of the last one. */
  #followed = 0;
  #offset = 0;
  #closed = false;
  /** The line of the offset asked for last. */
  #known = 0;
  #line = 1;
  #lineStart = 0;
  constructor(private readonly source: string) {
    this.#tokens = source.matchAll(TOKENS);
  }
  /** One-based line and column of an offset. */
  at(offset: number): XMLPosition {
    if (offset < this.#known) {
      this.#line = 1;
      this.#lineStart = this.#known = 0;
    }
    const passed = this.source.slice(this.#known, offset);
    for (let at = passed.indexOf("\n"); at >= 0; at = passed.indexOf("\n", at + 1)) {
      this.#line++;
      this.#lineStart = this.#known + at + 1;
    }
    this.#known = offset;
    return { line: this.#line, column: offset - this.#lineStart + 1 };
  }
  /**
   * Where the parser stands after its events so far, which only grow: behind the token the last
   * one came from.
   */
  after(events: readonly Kind[]): XMLPosition {
    for (; this.#followed < events.length; this.#followed++) {
      const event = events[this.#followed];
      if (event) this.#follow(event);
    }
    return this.at(this.#offset);
  }
  #follow(event: Kind): void {
    if (event === "namespaceStart" || event === "namespaceEnd") return;
    if (event === "end" && this.#closed) {
      this.#closed = false;
      return;
    }
    for (let next = this.#tokens.next(); !next.done; next = this.#tokens.next()) {
      const [token] = next.value;
      const kind = kindOf(token);
      if (kind !== event || token.startsWith("<?xml ")) continue;
      this.#offset = (next.value.index ?? 0) + token.length;
      this.#closed = kind === "start" && token.endsWith("/>");
      return;
    }
  }
}
/** The position a browser names in the text of a parser error. */
export function failurePosition(message: string): XMLPosition | undefined {
  const groups = /line(?: number)? (?<line>\d+)(?:,| at) column (?<column>\d+)/iu.exec(
    message,
  )?.groups;
  return groups ? { line: Number(groups["line"]), column: Number(groups["column"]) } : undefined;
}
