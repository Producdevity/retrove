const HEX = 16;
const DECIMAL = 10;
const LAST_CODE_POINT = 0x10_ffff;
const REPLACEMENT = "\ufffd";
/** The first named character after ASCII; the names below follow in order. */
const LATIN_START = 0xa0;
const LATIN = `nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg
plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave
Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH
Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig
agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml
eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml`;
const SYMBOLS: Readonly<Record<string, string>> = {
  ...{ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", OElig: "Œ", oelig: "œ", Scaron: "Š" },
  ...{ scaron: "š", Yuml: "Ÿ", fnof: "ƒ", circ: "ˆ", tilde: "˜", ensp: "\u2002", emsp: "\u2003" },
  ...{ thinsp: "\u2009", zwnj: "\u200c", zwj: "\u200d", lrm: "\u200e", rlm: "\u200f" },
  ...{ ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”" },
  ...{ bdquo: "„", dagger: "†", Dagger: "‡", bull: "•", hellip: "…", permil: "‰", prime: "′" },
  ...{ Prime: "″", lsaquo: "‹", rsaquo: "›", euro: "€", trade: "™", larr: "←", uarr: "↑" },
  ...{ rarr: "→", darr: "↓", harr: "↔", rArr: "⇒", hArr: "⇔", minus: "−", infin: "∞" },
  ...{ asymp: "≈", ne: "≠", le: "≤", ge: "≥", sum: "∑", prod: "∏", radic: "√", part: "∂" },
  ...{ int: "∫", loz: "◊", spades: "♠", clubs: "♣", hearts: "♥", diams: "♦", alpha: "α" },
  ...{ beta: "β", gamma: "γ", delta: "δ", Delta: "Δ", epsilon: "ε", theta: "θ", lambda: "λ" },
  ...{ mu: "μ", pi: "π", sigma: "σ", Sigma: "Σ", phi: "φ", omega: "ω", Omega: "Ω" },
};
let latin: Map<string, string> | undefined;
function namedCharacter(name: string): string | undefined {
  latin ??= new Map(
    LATIN.split(/\s+/u).map((each, index) => [each, String.fromCharCode(LATIN_START + index)]),
  );
  return SYMBOLS[name] ?? latin.get(name);
}
function numbered(digits: string, radix: number): string {
  const code = parseInt(digits, radix);
  return code > 0 && code <= LAST_CODE_POINT ? String.fromCodePoint(code) : REPLACEMENT;
}
/** Text with its character references replaced. */
export function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#x([0-9a-f]+)|#(\d+)|([a-z][a-z0-9]*));?/giu,
    (whole, hex?: string, decimal?: string, name?: string) => {
      if (hex) return numbered(hex, HEX);
      if (decimal) return numbered(decimal, DECIMAL);
      return namedCharacter(name ?? "") ?? whole;
    },
  );
}

export type Attributes = ReadonlyMap<string, string>;
export type HtmlToken =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "open"; readonly name: string; readonly attributes: Attributes }
  | { readonly kind: "close"; readonly name: string };

const RAW = /^(?:style|script|title|textarea)$/u;
const TAG =
  /<!--[^]*?(?:-->|$)|<[!?][^>]*>|<(\/?)([a-z][a-z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/giu;
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/gu;

function attributesOf(source: string): Attributes {
  const found = new Map<string, string>();
  for (const [, name = "", double, single, bare] of source.matchAll(ATTRIBUTE)) {
    const key = name.toLowerCase();
    if (!found.has(key)) found.set(key, decodeEntities(double ?? single ?? bare ?? ""));
  }
  return found;
}
/** The tags and the text between them. What a style, script or title holds is not markup. */
export function* htmlTokens(source: string): Generator<HtmlToken> {
  const tags = new RegExp(TAG);
  let position = 0;
  for (let match = tags.exec(source); match; match = tags.exec(source)) {
    if (match.index > position)
      yield { kind: "text", text: decodeEntities(source.slice(position, match.index)) };
    position = tags.lastIndex;
    const [, slash, tag, attributes = ""] = match,
      name = tag?.toLowerCase();
    if (!name) continue;
    if (slash) {
      yield { kind: "close", name };
      continue;
    }
    yield { kind: "open", name, attributes: attributesOf(attributes) };
    if (!RAW.test(name)) continue;
    const rest = source.slice(position),
      end = rest.search(new RegExp(`</${name}[\\s>]`, "iu")),
      text = end < 0 ? rest : rest.slice(0, end);
    if (text) yield { kind: "text", text };
    position += text.length;
    tags.lastIndex = position;
  }
  if (position < source.length)
    yield { kind: "text", text: decodeEntities(source.slice(position)) };
}
