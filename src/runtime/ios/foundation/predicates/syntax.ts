import { FORMAT_FUNCTIONS } from "./function-names";
import {
  COMPARISONS,
  Option,
  type Element,
  type Expression,
  type Operand,
  type Quantifier,
  type SetOperation,
} from "./nodes";
import {
  PredicateSyntaxError,
  pathOperand,
  tokenize,
  type FormatArguments,
  type Token,
} from "./tokens";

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
const ARITHMETIC = new Map([
  ["+", "add:to:"],
  ["-", "from:subtract:"],
  ["*", "multiply:by:"],
  ["/", "divide:by:"],
  ["**", "raise:toPower:"],
]);
const SET_OPERATIONS: readonly SetOperation[] = ["UNION", "INTERSECT", "MINUS"];
const ELEMENTS: readonly Element[] = ["FIRST", "LAST", "SIZE"];
const OPTION_LETTERS = new Map<string, number>([
  ["c", Option.Case],
  ["d", Option.Diacritic],
  ["n", Option.Normalized],
  ["l", Option.Locale],
]);
const QUANTIFIERS = ["ANY", "ALL", "NONE"];
/** What can only follow a value, so that "(a + b) > 3" is not read as a grouped predicate. */
const AFTER_VALUE: readonly string[] = [
  ...COMPARISONS,
  ...ARITHMETIC.keys(),
  ...SET_OPERATIONS,
  "[",
];
const SELF_PREFIX = /^SELF\./iu;
const PATH_SUFFIX = /^\.@?[a-z_]/iu;

const keyword = (token: Token | undefined): string => {
  const upper = token?.text.toUpperCase() ?? "";
  return SYMBOL_ALIASES.get(upper) ?? upper;
};
const unquoted = (token: string): string =>
  token
    .slice(1, -1)
    .replace(/\\(?:([nrt])|([\s\S]))/gu, (_, control?: string, other?: string) =>
      control ? ({ n: "\n", r: "\r", t: "\t" }[control] ?? "") : (other ?? ""),
    );
const call = (name: string, ...items: Operand[]): Operand => ({ kind: "function", name, items });
function negated(operand: Operand): Operand {
  if (operand.kind === "literal" && typeof operand.value === "number")
    return { ...operand, value: -operand.value };
  return call("multiply:by:", operand, { kind: "literal", value: -1 });
}

class Parser {
  private index = 0;
  constructor(
    private readonly format: string,
    private readonly tokens: readonly Token[],
  ) {}
  private fail(): never {
    throw new PredicateSyntaxError(this.format);
  }
  private accept(...words: readonly string[]): string | undefined {
    const word = keyword(this.tokens[this.index]);
    if (!words.includes(word)) return undefined;
    this.index++;
    return word;
  }
  private expect(word: string): void {
    if (!this.accept(word)) this.fail();
  }
  private finished<T>(result: T): T {
    return this.index === this.tokens.length ? result : this.fail();
  }
  predicate(): Expression {
    return this.finished(this.either());
  }
  value(): Operand {
    return this.finished(this.operand());
  }
  private either(): Expression {
    const children = [this.both()];
    while (this.accept("OR")) children.push(this.both());
    return group("or", children);
  }
  private both(): Expression {
    const children = [this.negation()];
    while (this.accept("AND")) children.push(this.negation());
    return group("and", children);
  }
  private negation(): Expression {
    return this.accept("NOT") ? { kind: "not", child: this.negation() } : this.primary();
  }
  private primary(): Expression {
    const grouped = this.grouped();
    if (grouped) return grouped;
    if (this.accept("TRUEPREDICATE")) return { kind: "constant", value: true };
    if (this.accept("FALSEPREDICATE")) return { kind: "constant", value: false };
    return this.comparison();
  }
  /** A parenthesised predicate, or undefined when the parentheses hold a value. */
  private grouped(): Expression | undefined {
    const start = this.index;
    if (!this.accept("(")) return undefined;
    try {
      const inner = this.either();
      this.expect(")");
      const next = this.tokens[this.index];
      if (!AFTER_VALUE.includes(keyword(next)) && !PATH_SUFFIX.test(next?.text ?? "")) return inner;
    } catch (error) {
      if (!(error instanceof PredicateSyntaxError)) throw error;
    }
    this.index = start;
    return undefined;
  }
  private comparison(): Expression {
    const word = this.accept(...QUANTIFIERS),
      quantifier: Quantifier | undefined =
        word === "ALL" ? "ALL" : word === undefined ? undefined : "ANY",
      left = this.operand(),
      symbol = this.accept(...COMPARISONS),
      operator = COMPARISONS.find((candidate) => candidate === symbol);
    if (!operator) return this.fail();
    const options = this.options(),
      right = this.operand();
    const compare: Expression = { kind: "compare", operator, left, right, quantifier, options };
    return word === "NONE" ? { kind: "not", child: compare } : compare;
  }
  private options(): number {
    const text = this.tokens[this.index]?.text.toLowerCase() ?? "";
    if (!/^\[[cdnl]+\]$/u.test(text)) return 0;
    this.index++;
    let options = 0;
    for (const letter of text) options |= OPTION_LETTERS.get(letter) ?? 0;
    return options;
  }
  private operand(): Operand {
    let left = this.sum();
    for (;;) {
      const word = this.accept(...SET_OPERATIONS),
        operation = SET_OPERATIONS.find((candidate) => candidate === word);
      if (!operation) return left;
      left = { kind: "set", operation, left, right: this.sum() };
    }
  }
  private binary(next: () => Operand, ...symbols: readonly string[]): Operand {
    let left = next();
    for (;;) {
      const name = ARITHMETIC.get(this.accept(...symbols) ?? "");
      if (!name) return left;
      left = call(name, left, next());
    }
  }
  private sum(): Operand {
    return this.binary(() => this.product(), "+", "-");
  }
  private product(): Operand {
    return this.binary(() => this.power(), "*", "/");
  }
  private power(): Operand {
    return this.binary(() => this.signed(), "**");
  }
  private signed(): Operand {
    return this.accept("-") ? negated(this.signed()) : this.postfix();
  }
  private postfix(): Operand {
    let operand = this.atom();
    for (;;) {
      const text = this.tokens[this.index]?.text ?? "";
      if (PATH_SUFFIX.test(text)) {
        this.index++;
        operand = pathOperand(text.slice(1), operand);
      } else if (this.accept("[")) {
        const word = this.accept(...ELEMENTS),
          name = ELEMENTS.find((candidate) => candidate === word);
        operand = call(
          "objectFrom:withIndex:",
          operand,
          name ? { kind: "element", name } : this.operand(),
        );
        this.expect("]");
      } else return operand;
    }
  }
  private atom(): Operand {
    const token = this.tokens[this.index++];
    if (!token) return this.fail();
    const { text, argument } = token;
    if (argument) return argument;
    if (/^["']/u.test(text)) return { kind: "literal", value: unquoted(text) };
    if (text === "{") return { kind: "list", items: this.items("}") };
    if (text === "(") {
      const inner = this.operand();
      this.expect(")");
      return inner;
    }
    if (/^0x/iu.test(text)) return { kind: "literal", value: Number(text) };
    if (/^[\d.]/u.test(text) && !PATH_SUFFIX.test(text))
      return { kind: "literal", value: Number(text), real: /[.e]/iu.test(text) };
    if (text.startsWith("$")) return { kind: "variable", name: text.slice(1) };
    return this.named(text);
  }
  private named(text: string): Operand {
    if (this.accept("(")) return this.called(text);
    const word = text.toUpperCase(),
      literal = LITERALS.get(word);
    if (literal !== undefined) return { kind: "literal", value: literal };
    if (word === "SELF") return { kind: "self" };
    if (word === "ANYKEY") return { kind: "anyKey" };
    if (!/^[#@a-z_]/iu.test(text)) return this.fail();
    return { kind: "path", path: text.replace(SELF_PREFIX, "").replace(/^#/u, "") };
  }
  private called(name: string): Operand {
    const word = name.toUpperCase();
    if (word === "SUBQUERY") return this.subquery();
    const items = this.items(")");
    if (word === "CAST") return call("castObject:toType:", ...items);
    if (word === "FUNCTION") {
      const [target, selector, ...rest] = items;
      if (!target || selector?.kind !== "literal" || typeof selector.value !== "string")
        return this.fail();
      return { kind: "function", name: selector.value, target, items: rest };
    }
    const known = name.includes(":") ? name : FORMAT_FUNCTIONS.get(name.toLowerCase());
    return known ? call(known, ...items) : this.fail();
  }
  private subquery(): Operand {
    const collection = this.operand();
    this.expect(",");
    const variable = this.atom();
    if (variable.kind !== "variable") return this.fail();
    this.expect(",");
    const predicate = this.either();
    this.expect(")");
    return { kind: "subquery", collection, variable: variable.name, predicate };
  }
  private items(end: string): Operand[] {
    const items: Operand[] = [];
    if (this.accept(end)) return items;
    do items.push(this.operand());
    while (this.accept(","));
    this.expect(end);
    return items;
  }
}
function group(kind: "and" | "or", children: readonly Expression[]): Expression {
  const [first] = children;
  return children.length === 1 && first ? first : { kind, children };
}

export function parsePredicate(format: string, args: FormatArguments): Expression {
  return new Parser(format, tokenize(format, args)).predicate();
}
export function parseExpression(format: string, args: FormatArguments): Operand {
  return new Parser(format, tokenize(format, args)).value();
}
