/** Supplies the values behind %@, %K and %d while a predicate format is parsed. */
export interface FormatArguments {
  object(): number;
  keyPath(): string;
  number(conversion: string): number | bigint;
}
export type Operand =
  | { readonly kind: "literal"; readonly value: string | number | bigint | boolean | null }
  | { readonly kind: "object"; readonly pointer: number }
  | { readonly kind: "path"; readonly path: string }
  | { readonly kind: "self" }
  | { readonly kind: "list"; readonly items: readonly Operand[] };
export const COMPARISONS = [
  "==",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
  "BEGINSWITH",
  "ENDSWITH",
  "CONTAINS",
  "LIKE",
  "MATCHES",
  "IN",
  "BETWEEN",
] as const;
export type Comparison = (typeof COMPARISONS)[number];
export type Quantifier = "ANY" | "ALL" | "NONE";
export type Expression =
  | { readonly kind: "constant"; readonly value: boolean }
  | { readonly kind: "not"; readonly child: Expression }
  | { readonly kind: "and" | "or"; readonly children: readonly Expression[] }
  | {
      readonly kind: "compare";
      readonly operator: Comparison;
      readonly left: Operand;
      readonly right: Operand;
      readonly quantifier?: Quantifier | undefined;
      readonly ignoresCase: boolean;
      readonly ignoresDiacritics: boolean;
    };

const TOKEN =
  /\s+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|%(?:@|K|(?:ll|l|h|q)?[diuxfgeEG])|\[[cdn]+\]|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[=!<>]=|=[<>]|<>|&&|\|\||[#@]?[A-Za-z_][\w]*(?:\.@?[A-Za-z_]\w*)*|[=<>!(){},-]/uy;
const SYMBOL_ALIASES = new Map([
  ["=", "=="],
  ["<>", "!="],
  ["=<", "<="],
  ["=>", ">="],
  ["&&", "AND"],
  ["||", "OR"],
  ["!", "NOT"],
  ["SOME", "ANY"],
]);
const LITERALS = new Map<string, boolean | null>([
  ["TRUE", true],
  ["YES", true],
  ["FALSE", false],
  ["NO", false],
  ["NIL", null],
  ["NULL", null],
]);
const QUANTIFIERS: readonly Quantifier[] = ["ANY", "ALL", "NONE"];
const SELF_PREFIX = /^SELF\./iu;

function tokenize(format: string): string[] {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < format.length) {
    const at = TOKEN.lastIndex,
      match = TOKEN.exec(format);
    if (!match) throw new Error(`Unable to parse the predicate format at ${at}: "${format}"`);
    if (match[0].trim()) tokens.push(match[0]);
  }
  return tokens;
}
const keyword = (token: string | undefined): string => {
  const upper = token?.toUpperCase() ?? "";
  return SYMBOL_ALIASES.get(upper) ?? upper;
};
const unquoted = (token: string): string =>
  token
    .slice(1, -1)
    .replace(/\\(?:([nrt])|([\s\S]))/gu, (_, control?: string, other?: string) =>
      control ? ({ n: "\n", r: "\r", t: "\t" }[control] ?? "") : (other ?? ""),
    );

class Parser {
  private index = 0;
  constructor(
    private readonly format: string,
    private readonly tokens: readonly string[],
    private readonly args: FormatArguments,
  ) {}
  private fail(): never {
    throw new Error(`Unable to parse the predicate format "${this.format}"`);
  }
  private accept(...words: string[]): string | undefined {
    const word = keyword(this.tokens[this.index]);
    if (!words.includes(word)) return undefined;
    this.index++;
    return word;
  }
  private expect(word: string): void {
    if (!this.accept(word)) this.fail();
  }
  parse(): Expression {
    const expression = this.either();
    if (this.index !== this.tokens.length) this.fail();
    return expression;
  }
  private either(): Expression {
    const children = [this.both()];
    while (this.accept("OR")) children.push(this.both());
    return group("or", children);
  }
  private both(): Expression {
    const children = [this.negated()];
    while (this.accept("AND")) children.push(this.negated());
    return group("and", children);
  }
  private negated(): Expression {
    return this.accept("NOT") ? { kind: "not", child: this.negated() } : this.primary();
  }
  private primary(): Expression {
    if (this.accept("(")) {
      const inner = this.either();
      this.expect(")");
      return inner;
    }
    if (this.accept("TRUEPREDICATE")) return { kind: "constant", value: true };
    if (this.accept("FALSEPREDICATE")) return { kind: "constant", value: false };
    return this.comparison();
  }
  private comparison(): Expression {
    const word = this.accept(...QUANTIFIERS),
      quantifier = QUANTIFIERS.find((candidate) => candidate === word),
      left = this.operand(),
      symbol = keyword(this.tokens[this.index++]),
      operator = COMPARISONS.find((candidate) => candidate === symbol);
    if (!operator) return this.fail();
    const next = this.tokens[this.index] ?? "",
      modifiers = /^\[[cdn]+\]$/u.test(next) ? next : "";
    if (modifiers) this.index++;
    return {
      kind: "compare",
      operator,
      left,
      right: this.operand(),
      quantifier,
      ignoresCase: modifiers.includes("c"),
      ignoresDiacritics: modifiers.includes("d"),
    };
  }
  private operand(): Operand {
    const token = this.tokens[this.index++];
    if (token === undefined) return this.fail();
    if (/^["']/u.test(token)) return { kind: "literal", value: unquoted(token) };
    if (token === "{") return this.list();
    if (token === "-") {
      const operand = this.operand();
      if (operand.kind !== "literal" || typeof operand.value !== "number") return this.fail();
      return { kind: "literal", value: -operand.value };
    }
    if (/^[\d.]/u.test(token)) return { kind: "literal", value: Number(token) };
    if (token === "%@") return { kind: "object", pointer: this.args.object() };
    if (token === "%K") return { kind: "path", path: this.args.keyPath() };
    if (token.startsWith("%")) return { kind: "literal", value: this.args.number(token.slice(1)) };
    const word = token.toUpperCase(),
      literal = LITERALS.get(word);
    if (literal !== undefined) return { kind: "literal", value: literal };
    if (word === "SELF") return { kind: "self" };
    if (!/^[#@A-Za-z_]/u.test(token)) return this.fail();
    return { kind: "path", path: token.replace(SELF_PREFIX, "").replace(/^#/u, "") };
  }
  private list(): Operand {
    const items: Operand[] = [];
    if (this.accept("}")) return { kind: "list", items };
    do items.push(this.operand());
    while (this.accept(","));
    this.expect("}");
    return { kind: "list", items };
  }
}
function group(kind: "and" | "or", children: readonly Expression[]): Expression {
  const [first] = children;
  return children.length === 1 && first ? first : { kind, children };
}

export function parsePredicate(format: string, args: FormatArguments): Expression {
  return new Parser(format, tokenize(format), args).parse();
}
