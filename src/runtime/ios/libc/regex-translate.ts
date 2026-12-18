import { hex, isLetter, otherCase, parseBracket } from "./regex-bracket";
import { REPEAT_LIMIT, RegexCode, RegexError } from "./regex-constants";

export interface Syntax {
  readonly extended: boolean;
  readonly enhanced: boolean;
  readonly ignoreCase: boolean;
  readonly newline: boolean;
  readonly noSpecial: boolean;
  /** `^` and `$` are suppressed at the ends of the input (REG_NOTBOL, REG_NOTEOL). */
  readonly notBeginning: boolean;
  readonly notEnd: boolean;
}
export interface Translation {
  readonly source: string;
  readonly groups: number;
}

const NEVER = "(?!)";
const WORD_START = "\\b(?=\\w)";
const WORD_END = "\\b(?<=\\w)";
const ENHANCED_ESCAPES: Readonly<Record<string, string>> = {
  d: "[0-9]",
  D: "[^0-9]",
  s: "[ \\t\\n\\v\\f\\r]",
  S: "[^ \\t\\n\\v\\f\\r]",
  w: "\\w",
  W: "\\W",
  b: "\\b",
  B: "\\B",
  "<": WORD_START,
  ">": WORD_END,
  t: "\\x09",
  n: "\\x0a",
  r: "\\x0d",
  f: "\\x0c",
  a: "\\x07",
  e: "\\x1b",
};
const DIGIT = /[0-9]/;
const INTERVAL = /^(?<low>\d+)(?<comma>,(?<high>\d*))?/;
const ESCAPED = 2;

class Translator {
  at = 0;
  groups = 0;
  depth = 0;
  readonly closed = new Set<number>();

  constructor(
    readonly text: string,
    readonly syntax: Syntax,
  ) {}

  /** The operators of this syntax: ERE spells them bare, BRE with a backslash. */
  private operator(marker: string): boolean {
    const { text, at, syntax } = this;
    return syntax.extended ? text.charAt(at) === marker : text.startsWith(`\\${marker}`, at);
  }

  private skipOperator(): void {
    this.at += this.syntax.extended ? 1 : ESCAPED;
  }

  private alternation(): boolean {
    return this.syntax.extended || this.syntax.enhanced ? this.operator("|") : false;
  }

  private groupEnd(): boolean {
    return this.depth > 0 && this.operator(")");
  }

  private branchEnd(): boolean {
    return this.at >= this.text.length || this.alternation() || this.groupEnd();
  }

  alternatives(): string {
    const branches = [this.sequence()];
    while (this.alternation()) {
      this.skipOperator();
      branches.push(this.sequence());
    }
    return branches.join("|");
  }

  private sequence(): string {
    const pieces: string[] = [];
    while (!this.branchEnd()) {
      const first = !pieces.length;
      const atom = this.atom(first);
      pieces.push(atom.anchor ? atom.source : this.repeat(atom.source));
    }
    if (!pieces.length) throw new RegexError(RegexCode.Empty);
    return pieces.join("");
  }

  private literal(code: number): string {
    if (this.syntax.ignoreCase && isLetter(code)) return `[${hex(code)}${hex(otherCase(code))}]`;
    return hex(code);
  }

  private beginning(): string {
    const { newline, notBeginning } = this.syntax;
    if (notBeginning) return newline ? "(?<=\\n)" : NEVER;
    return newline ? "(?<![^\\n])" : "(?<![\\s\\S])";
  }

  private ending(): string {
    const { newline, notEnd } = this.syntax;
    if (notEnd) return newline ? "(?=\\n)" : NEVER;
    return newline ? "(?![^\\n])" : "(?![\\s\\S])";
  }

  private atom(first: boolean): { source: string; anchor: boolean } {
    const { text, syntax } = this;
    const c = text.charAt(this.at);
    const plain = (code: number) => ({ source: this.literal(code), anchor: false });
    if (syntax.noSpecial) return plain(text.charCodeAt(this.at++));
    if (c === "\\") return this.escape();
    this.at++;
    if (c === "[") return this.bracket();
    if (c === ".") return { source: syntax.newline ? "[^\\n]" : "[\\s\\S]", anchor: false };
    if (c === "^" && (syntax.extended || first))
      return { source: `(?:${this.beginning()})`, anchor: true };
    if (c === "$" && (syntax.extended || this.branchEnd()))
      return { source: `(?:${this.ending()})`, anchor: true };
    if (syntax.extended) return this.extendedAtom(c);
    return plain(c.charCodeAt(0));
  }

  private extendedAtom(c: string): { source: string; anchor: boolean } {
    if (c === "(") return { source: this.group(), anchor: false };
    if (c === "*" || c === "+" || c === "?") throw new RegexError(RegexCode.BadOperand);
    if (c === "{" && DIGIT.test(this.text.charAt(this.at)))
      throw new RegexError(RegexCode.BadOperand);
    return { source: this.literal(c.charCodeAt(0)), anchor: false };
  }

  private bracket(): { source: string; anchor: boolean } {
    const { text, syntax } = this;
    for (const [marker, source] of [
      ["[:<:]]", WORD_START],
      ["[:>:]]", WORD_END],
    ] as const)
      if (text.startsWith(marker, this.at)) {
        this.at += marker.length;
        return { source: `(?:${source})`, anchor: false };
      }
    const bracket = parseBracket(text, this.at, syntax);
    this.at = bracket.next;
    return { source: bracket.source, anchor: false };
  }

  private group(): string {
    this.groups++;
    const id = this.groups;
    this.depth++;
    const body = this.alternatives();
    if (!this.groupEnd()) throw new RegexError(RegexCode.Parenthesis);
    this.skipOperator();
    this.depth--;
    this.closed.add(id);
    return `(${body})`;
  }

  private escape(): { source: string; anchor: boolean } {
    const { text, syntax } = this;
    this.at++;
    if (this.at >= text.length) throw new RegexError(RegexCode.Escape);
    const c = text.charAt(this.at++);
    if (!syntax.extended && c === "(") return { source: this.group(), anchor: false };
    if (!syntax.extended && c === ")") throw new RegexError(RegexCode.Parenthesis);
    if (!syntax.extended && c === "{") throw new RegexError(RegexCode.BadOperand);
    if (c >= "1" && c <= "9") {
      if (!this.closed.has(Number(c))) throw new RegexError(RegexCode.SubexpressionReference);
      return { source: `(?:\\${c})`, anchor: false };
    }
    const special = syntax.enhanced ? ENHANCED_ESCAPES[c] : undefined;
    if (special !== undefined) return { source: `(?:${special})`, anchor: false };
    return { source: this.literal(c.charCodeAt(0)), anchor: false };
  }

  private interval(): string {
    const body = INTERVAL.exec(this.text.slice(this.at));
    if (!body) throw new RegexError(RegexCode.BadRepeat);
    this.at += body[0].length;
    const close = this.syntax.extended ? "}" : "\\}";
    if (!this.text.startsWith(close, this.at)) {
      const end = this.at >= this.text.length;
      throw new RegexError(end ? RegexCode.Brace : RegexCode.BadRepeat);
    }
    this.at += close.length;
    const groups = body.groups ?? {};
    const low = Number(groups.low);
    const high = groups.comma === undefined ? low : groups.high ? Number(groups.high) : undefined;
    if (low > REPEAT_LIMIT || (high !== undefined && (high > REPEAT_LIMIT || high < low)))
      throw new RegexError(RegexCode.BadRepeat);
    return high === undefined ? `{${low},}` : `{${low},${high}}`;
  }

  private quantifier(): string | undefined {
    const { text, at, syntax } = this;
    if (at >= text.length) return undefined;
    const bare = text.charAt(at);
    if (bare === "*") {
      this.at++;
      return "*";
    }
    if (syntax.extended && (bare === "+" || bare === "?")) {
      this.at++;
      return bare;
    }
    if (syntax.extended && bare === "{" && DIGIT.test(text.charAt(at + 1))) {
      this.at++;
      return this.interval();
    }
    if (!syntax.extended && text.startsWith("\\{", at)) {
      this.at += ESCAPED;
      return this.interval();
    }
    if (
      !syntax.extended &&
      syntax.enhanced &&
      (text.startsWith("\\+", at) || text.startsWith("\\?", at))
    ) {
      this.at += ESCAPED;
      return text.charAt(at + 1);
    }
    return undefined;
  }

  private repeat(atom: string): string {
    let source = atom;
    for (let count = 0; ; count++) {
      const mark = this.quantifier();
      if (mark === undefined) return source;
      if (count && this.syntax.extended) throw new RegexError(RegexCode.BadOperand);
      const lazy = this.syntax.enhanced && this.text.charAt(this.at) === "?";
      if (lazy) this.at++;
      source = `(?:${source})${mark}${lazy ? "?" : ""}`;
    }
  }
}

/** Translates a POSIX basic or extended expression into JavaScript regular expression source. */
export function translate(pattern: string, syntax: Syntax): Translation {
  if (!pattern) throw new RegexError(RegexCode.Empty);
  const translator = new Translator(pattern, syntax);
  const source = translator.alternatives();
  if (translator.at < pattern.length) throw new RegexError(RegexCode.Parenthesis);
  return { source, groups: translator.groups };
}
