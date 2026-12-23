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
/** One-based line and column of an offset. */
export function positionAt(source: string, offset: number): XMLPosition {
  const before = source.slice(0, offset);
  const lineStart = before.lastIndexOf("\n") + 1;
  return { line: before.split("\n").length, column: offset - lineStart + 1 };
}
/** Where the parser stands after the events so far: behind the token the last one came from. */
export function eventPosition(source: string, events: readonly Kind[]): XMLPosition {
  let offset = 0,
    closed = false;
  const tokens = source.matchAll(TOKENS);
  for (const event of events) {
    if (event === "namespaceStart" || event === "namespaceEnd") continue;
    if (event === "end" && closed) {
      closed = false;
      continue;
    }
    for (let next = tokens.next(); !next.done; next = tokens.next()) {
      const [token] = next.value;
      const kind = kindOf(token);
      if (kind !== event || token.startsWith("<?xml ")) continue;
      offset = next.value.index + token.length;
      closed = kind === "start" && token.endsWith("/>");
      break;
    }
  }
  return positionAt(source, offset);
}
/** The position a browser names in the text of a parser error. */
export function failurePosition(message: string): XMLPosition | undefined {
  const groups = /line(?: number)? (?<line>\d+)(?:,| at) column (?<column>\d+)/iu.exec(
    message,
  )?.groups;
  return groups ? { line: Number(groups["line"]), column: Number(groups["column"]) } : undefined;
}
