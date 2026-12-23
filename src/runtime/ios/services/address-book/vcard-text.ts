const LINE_LIMIT = 75;
const LINE_END = "\r\n";
const COMPONENT = /(?:\\.|[^;\\])*/gu;

export interface CardLine {
  /** The property name in capitals, without its group. */
  readonly name: string;
  readonly group: string;
  /** The values of the TYPE parameters in capitals. */
  readonly types: readonly string[];
  readonly encoding: string;
  /** The text as it is written, with its escapes. */
  readonly value: string;
}

export const escapeText = (text: string): string =>
  text.replace(/[\\;,]/gu, "\\$&").replace(/\r?\n/gu, "\\n");
export const unescapeText = (text: string): string =>
  text.replace(/\\(.)/gu, (_, character: string) =>
    character.toLowerCase() === "n" ? "\n" : character,
  );
/** The parts between the semicolons of a structured value. */
export function components(value: string): string[] {
  const parts: string[] = [];
  for (let at = 0; at <= value.length;) {
    COMPONENT.lastIndex = at;
    const part = COMPONENT.exec(value)?.[0] ?? "";
    parts.push(unescapeText(part));
    at += part.length + 1;
  }
  return parts;
}

/** Splits long lines, whose continuations start with a space. */
export function cardText(lines: readonly string[]): string {
  const folded = lines.flatMap((line) => {
    const pieces = [line.slice(0, LINE_LIMIT)];
    for (let at = LINE_LIMIT; at < line.length; at += LINE_LIMIT - 1)
      pieces.push(` ${line.slice(at, at + LINE_LIMIT - 1)}`);
    return pieces;
  });
  return folded.map((line) => line + LINE_END).join("");
}

function parseLine(line: string): CardLine | undefined {
  const match = /^([^:;]+)((?:;(?:"[^"]*"|[^":])*)?):(.*)$/su.exec(line);
  if (!match) return undefined;
  const [, full = "", parameters = "", value = ""] = match;
  const dot = full.lastIndexOf(".");
  const types: string[] = [];
  let encoding = "";
  for (const parameter of parameters.split(";").filter(Boolean)) {
    const [key = "", setting] = parameter.toUpperCase().split("=");
    if (key === "ENCODING") encoding = setting ?? "";
    else if (key === "TYPE" || setting === undefined)
      types.push(...(setting ?? key).replaceAll('"', "").split(","));
  }
  return {
    name: full.slice(dot + 1).toUpperCase(),
    group: dot < 0 ? "" : full.slice(0, dot).toLowerCase(),
    types,
    encoding,
    value,
  };
}

/** The lines of every card in a text, without BEGIN and END. */
export function parseCards(text: string): CardLine[][] {
  const cards: CardLine[][] = [];
  let card: CardLine[] | undefined;
  for (const raw of text.replace(/\r?\n[ \t]/gu, "").split(/\r?\n/u)) {
    const line = parseLine(raw);
    if (line?.name === "BEGIN") card = [];
    else if (line?.name === "END") {
      if (card) cards.push(card);
      card = undefined;
    } else if (line) card?.push(line);
  }
  return cards;
}
