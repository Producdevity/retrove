import type { Operand } from "./nodes";

/** Supplies the values behind %@, %K and %d, in the order they appear in the format. */
export interface FormatArguments {
  object(): number;
  keyPath(): string;
  number(conversion: string): Operand;
}
export interface Token {
  readonly text: string;
  /** The value of a format argument. */
  readonly argument?: Operand;
}
const TOKEN =
  /\s+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|%(?:@|K|(?:ll|l|h|q)?[diuxfgeEG])|\[[cdnl]+\]|0x[\da-f]+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|\*\*|:=|[=!<>]=|=[<>]|<>|&&|\|\||\$[a-z_]\w*|\.@?[a-z_]\w*(?:\.@?[a-z_]\w*)*|[a-z_]\w*:(?:[a-z_]\w*:)*(?=\s*\()|[#@]?[a-z_]\w*(?:\.@?[a-z_]\w*)*|[=<>!(){}[\],*/+-]/iuy;

function argumentFor(token: string, args: FormatArguments): Operand | undefined {
  if (!token.startsWith("%")) return undefined;
  if (token === "%@") return { kind: "object", pointer: args.object() };
  if (token === "%K") return pathOperand(args.keyPath());
  return args.number(token.slice(1));
}
export function pathOperand(path: string, target?: Operand): Operand {
  if (target?.kind === "path") return { ...target, path: `${target.path}.${path}` };
  return target && target.kind !== "self" ? { kind: "path", path, target } : { kind: "path", path };
}
export function tokenize(format: string, args: FormatArguments): Token[] {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < format.length) {
    const match = TOKEN.exec(format);
    if (!match) throw new PredicateSyntaxError(format);
    const [text] = match;
    if (!text.trim()) continue;
    const argument = argumentFor(text, args);
    tokens.push(argument ? { text, argument } : { text });
  }
  return tokens;
}
export class PredicateSyntaxError extends Error {
  constructor(format: string) {
    super(`Unable to parse the format string "${format}"`);
  }
}
