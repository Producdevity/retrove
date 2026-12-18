import { describe, expect, test } from "vite-plus/test";
import { read32, type GuestMemory } from "../../memory/guest-memory";
import { regexImports } from "./regex-imports";

const Flag = { Extended: 1, IgnoreCase: 2, NoSub: 4, Newline: 8, Enhanced: 0x100 };
const Exec = { NotBol: 1, NotEol: 2, StartEnd: 4 };
const Code = {
  NoMatch: 1,
  BadPat: 2,
  ECtype: 4,
  EEscape: 5,
  ESubreg: 6,
  EBrack: 7,
  EParen: 8,
  EBrace: 9,
  BadBr: 10,
  ERange: 11,
  BadRpt: 13,
  Empty: 14,
};

function setup() {
  const bytes = new Uint8Array(0x10000);
  const cpu: GuestMemory = {
    read: (address, size) => bytes.slice(address, address + size),
    write: (address, data) => bytes.set(data, address),
  };
  let top = 0x100;
  const alloc = (size: number): number => {
    const at = top;
    top += (size + 7) & ~7;
    return at;
  };
  const string = (text: string): number => {
    const data = Uint8Array.from(text, (character) => character.charCodeAt(0));
    const at = alloc(data.length + 1);
    cpu.write(at, data);
    return at;
  };
  const imports = regexImports(cpu);
  const call = (name: string, ...args: number[]): unknown =>
    imports[name]?.((index) => args[index] ?? 0);
  const num = (value: unknown): number => (typeof value === "number" ? value : Number.NaN);
  const compile = (pattern: string, flags: number) => {
    const preg = alloc(16);
    return { preg, code: num(call("_regcomp", preg, string(pattern), flags)) };
  };
  const spans = (pmatch: number, count: number) =>
    Array.from({ length: count }, (_, index) => {
      const view = new DataView(cpu.read(pmatch + index * 16, 16).buffer);
      return [Number(view.getBigInt64(0, true)), Number(view.getBigInt64(8, true))];
    });
  const exec = (preg: number, text: string, count = 0, flags = 0) => {
    const pmatch = alloc(Math.max(count, 1) * 16);
    const code = num(call("_regexec", preg, string(text), count, pmatch, flags));
    return { code, spans: spans(pmatch, count), pmatch };
  };
  return { cpu, call, num, string, alloc, compile, exec };
}

function match(pattern: string, flags: number, text: string, count = 1, exec = 0) {
  const env = setup();
  const compiled = env.compile(pattern, flags);
  expect(compiled.code).toBe(0);
  return env.exec(compiled.preg, text, count, exec);
}

describe("regcomp and regexec", () => {
  test("ERE reports offsets for every group and -1 for unmatched ones", () => {
    const result = match("(a+)(x)?(b|c)", Flag.Extended, "zaabq", 4);
    expect(result.code).toBe(0);
    expect(result.spans).toEqual([
      [1, 4],
      [1, 3],
      [-1, -1],
      [3, 4],
    ]);
  });

  test("regcomp records the group count and requests beyond it come back unmatched", () => {
    const env = setup();
    const { preg } = env.compile("(a)(b)", Flag.Extended);
    expect(read32(env.cpu, preg + 4)).toBe(2);
    expect(env.exec(preg, "ab", 4).spans).toEqual([
      [0, 2],
      [0, 1],
      [1, 2],
      [-1, -1],
    ]);
    expect(env.exec(preg, "xx", 1).code).toBe(Code.NoMatch);
  });

  test("BRE treats operators literally unless escaped", () => {
    expect(match("a+b?", 0, "xa+b?", 1).spans).toEqual([[1, 5]]);
    expect(match("\\(ab\\)*c", 0, "ababc", 2).spans).toEqual([
      [0, 5],
      [2, 4],
    ]);
    expect(match("*a", 0, "x*a", 1).spans).toEqual([[1, 3]]);
    expect(match("^*a", 0, "*a", 1).spans).toEqual([[0, 2]]);
    expect(match("a\\{2,3\\}", 0, "aaaa", 1).spans).toEqual([[0, 3]]);
    expect(match("a^b$c", 0, "a^b$c", 1).spans).toEqual([[0, 5]]);
    expect(match("\\(a\\)\\1", 0, "xaa", 2).spans).toEqual([
      [1, 3],
      [1, 2],
    ]);
  });

  test("ERE intervals, anchors and a lone brace", () => {
    expect(match("^a{2}$", Flag.Extended, "aa").code).toBe(0);
    expect(match("^a{2}$", Flag.Extended, "aaa").code).toBe(Code.NoMatch);
    expect(match("a{x", Flag.Extended, "a{x", 1).spans).toEqual([[0, 3]]);
    expect(match("a{,2}", Flag.Extended, "a{,2}", 1).spans).toEqual([[0, 5]]);
    expect(match("a)", Flag.Extended, "a)", 1).spans).toEqual([[0, 2]]);
  });

  test("bracket expressions with classes, ranges and special first characters", () => {
    expect(match("[[:alpha:]_]+", Flag.Extended, "12ab_c9", 1).spans).toEqual([[2, 6]]);
    expect(match("[^[:space:]]+", Flag.Extended, "  hi there", 1).spans).toEqual([[2, 4]]);
    expect(match("[]a]+", Flag.Extended, "x]a]", 1).spans).toEqual([[1, 4]]);
    expect(match("[a-]+", Flag.Extended, "b-a-", 1).spans).toEqual([[1, 4]]);
    expect(match("[[.-.]a]+", Flag.Extended, "x-a", 1).spans).toEqual([[1, 3]]);
    expect(match("[[=a=]]", Flag.Extended, "ba", 1).spans).toEqual([[1, 2]]);
    expect(match("[\\]+", Flag.Extended, "a\\b", 1).spans).toEqual([[1, 2]]);
  });

  test("REG_ICASE folds ASCII letters only, including inside ranges and classes", () => {
    expect(match("hello", Flag.IgnoreCase, "say HeLLo", 1).spans).toEqual([[4, 9]]);
    expect(match("[a-c]+", Flag.Extended | Flag.IgnoreCase, "xABCd", 1).spans).toEqual([[1, 4]]);
    expect(match("[[:upper:]]+", Flag.Extended | Flag.IgnoreCase, "abC", 1).spans).toEqual([
      [0, 3],
    ]);
    expect(match("\xe9", Flag.IgnoreCase, "\xc9").code).toBe(Code.NoMatch);
  });

  test("REG_NEWLINE makes lines the anchoring unit and keeps dot off newlines", () => {
    expect(match("^b$", Flag.Newline, "a\nb\nc", 1).spans).toEqual([[2, 3]]);
    expect(match("^b$", 0, "a\nb\nc").code).toBe(Code.NoMatch);
    expect(match("a.b", Flag.Newline, "a\nb").code).toBe(Code.NoMatch);
    expect(match("a.b", 0, "a\nb").code).toBe(0);
    expect(match("a[^x]b", Flag.Newline, "a\nb").code).toBe(Code.NoMatch);
  });

  test("REG_NOTBOL, REG_NOTEOL and REG_STARTEND", () => {
    expect(match("^a", 0, "a", 1, Exec.NotBol).code).toBe(Code.NoMatch);
    expect(match("a$", 0, "a", 1, Exec.NotEol).code).toBe(Code.NoMatch);
    expect(match("^b", Flag.Newline, "a\nb", 1, Exec.NotBol).spans).toEqual([[2, 3]]);
    const env = setup();
    const { preg } = env.compile("b+", Flag.Extended);
    const text = env.string("abbbcbb");
    const pmatch = env.alloc(16);
    env.cpu.write(pmatch, Uint8Array.of(4, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0));
    expect(env.num(env.call("_regexec", preg, text, 1, pmatch, Exec.StartEnd))).toBe(0);
    expect(new DataView(env.cpu.read(pmatch, 16).buffer).getBigInt64(0, true)).toBe(5n);
    const anchored = env.compile("^c", Flag.Extended);
    env.cpu.write(pmatch, Uint8Array.of(4, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0));
    expect(env.num(env.call("_regexec", anchored.preg, text, 1, pmatch, Exec.StartEnd))).toBe(0);
    env.cpu.write(pmatch, Uint8Array.of(3, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0));
    expect(env.num(env.call("_regexec", anchored.preg, text, 1, pmatch, Exec.StartEnd))).toBe(
      Code.NoMatch,
    );
  });

  test("REG_NOSUB leaves pmatch untouched and offsets count bytes", () => {
    const env = setup();
    const { preg } = env.compile("b", Flag.NoSub);
    const pmatch = env.alloc(16);
    env.cpu.write(pmatch, Uint8Array.of(9, 9, 9, 9));
    expect(env.num(env.call("_regexec", preg, env.string("abc"), 1, pmatch, 0))).toBe(0);
    expect(env.cpu.read(pmatch, 1)[0]).toBe(9);
    expect(match("b", 0, "\xc3\xa9b", 1).spans).toEqual([[2, 3]]);
  });

  test("enhanced mode adds shorthand classes, word boundaries and lazy repeats", () => {
    const flags = Flag.Extended | Flag.Enhanced;
    expect(match("\\d+", flags, "ab123", 1).spans).toEqual([[2, 5]]);
    expect(match("a.*?b", flags, "aXbXb", 1).spans).toEqual([[0, 3]]);
    expect(match("\\<foo\\>", flags, "a foo b", 1).spans).toEqual([[2, 5]]);
    expect(match("\\bfoo\\b", flags, "afoo foo", 1).spans).toEqual([[5, 8]]);
    expect(match("a\\|b", Flag.Enhanced, "xb", 1).spans).toEqual([[1, 2]]);
    expect(match("[[:<:]]foo[[:>:]]", Flag.Extended, "afoo foo", 1).spans).toEqual([[5, 8]]);
    expect(match("\\d", Flag.Extended, "d", 1).spans).toEqual([[0, 1]]);
  });

  test("invalid patterns return the matching error codes", () => {
    const cases: [string, number, number][] = [
      ["(a", Flag.Extended, Code.EParen],
      ["a**", Flag.Extended, Code.BadRpt],
      ["*a", Flag.Extended, Code.BadRpt],
      ["a{2,1}", Flag.Extended, Code.BadBr],
      ["a{300}", Flag.Extended, Code.BadBr],
      ["a{2", Flag.Extended, Code.EBrace],
      ["[a", Flag.Extended, Code.EBrack],
      ["[z-a]", Flag.Extended, Code.ERange],
      ["[[:foo:]]", Flag.Extended, Code.ECtype],
      ["a\\", 0, Code.EEscape],
      ["\\(a\\)\\2", 0, Code.ESubreg],
      ["()", Flag.Extended, Code.Empty],
      ["a|", Flag.Extended, Code.Empty],
      ["", 0, Code.Empty],
      ["a\\)", 0, Code.EParen],
    ];
    for (const [pattern, flags, code] of cases)
      expect([pattern, setup().compile(pattern, flags).code]).toEqual([pattern, code]);
  });

  test("regerror describes codes, truncates and converts names", () => {
    const env = setup();
    const buffer = env.alloc(64);
    const text = () =>
      new TextDecoder().decode(
        env.cpu.read(buffer, 64).subarray(0, env.cpu.read(buffer, 64).indexOf(0)),
      );
    expect(env.num(env.call("_regerror", Code.EParen, 0, buffer, 64))).toBe(
      "parentheses not balanced".length + 1,
    );
    expect(text()).toBe("parentheses not balanced");
    expect(env.num(env.call("_regerror", Code.NoMatch, 0, buffer, 5))).toBe(
      "regexec() failed to match".length + 1,
    );
    expect(text()).toBe("rege");
    expect(env.num(env.call("_regerror", Code.NoMatch, 0, 0, 0))).toBe(26);
    expect(env.num(env.call("_regerror", 0x100 | Code.BadBr, 0, buffer, 64))).toBe(10);
    expect(text()).toBe("REG_BADBR");
    expect(env.num(env.call("_regerror", 99, 0, buffer, 64))).toBeGreaterThan(10);
  });

  test("regfree invalidates the expression and regncomp/regnexec take lengths", () => {
    const env = setup();
    const { preg } = env.compile("ab", 0);
    expect(env.exec(preg, "ab").code).toBe(0);
    env.call("_regfree", preg);
    expect(env.exec(preg, "ab").code).toBe(Code.BadPat);
    const sized = env.alloc(16);
    expect(env.num(env.call("_regncomp", sized, env.string("abc"), 2, 0))).toBe(0);
    const pmatch = env.alloc(16);
    expect(env.num(env.call("_regnexec", sized, env.string("xabc"), 4, 1, pmatch, 0))).toBe(0);
    expect(new DataView(env.cpu.read(pmatch, 16).buffer).getBigInt64(8, true)).toBe(3n);
    expect(env.num(env.call("_regnexec", sized, env.string("xabc"), 2, 0, 0, 0))).toBe(
      Code.NoMatch,
    );
  });
});
