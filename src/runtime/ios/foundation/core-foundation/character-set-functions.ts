import { allocatorDenied } from "./allocator";
import { bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const CHARACTER_SET = "NSCharacterSet";
const MUTABLE_CHARACTER_SET = "NSMutableCharacterSet";
/** CFCharacterSetPredefinedSet identifiers. */
const Predefined = {
  Control: 1,
  Whitespace: 2,
  WhitespaceAndNewline: 3,
  DecimalDigit: 4,
  Letter: 5,
  LowercaseLetter: 6,
  UppercaseLetter: 7,
  NonBase: 8,
  Decomposable: 9,
  AlphaNumeric: 10,
  Punctuation: 11,
  Illegal: 12,
  CapitalizedLetter: 13,
  Symbol: 14,
  Newline: 15,
} as const;
/** The NSCharacterSet class method that makes each predefined set. */
const PREDEFINED: ReadonlyMap<number, string> = new Map([
  [Predefined.Control, "controlCharacterSet"],
  [Predefined.Whitespace, "whitespaceCharacterSet"],
  [Predefined.WhitespaceAndNewline, "whitespaceAndNewlineCharacterSet"],
  [Predefined.DecimalDigit, "decimalDigitCharacterSet"],
  [Predefined.Letter, "letterCharacterSet"],
  [Predefined.LowercaseLetter, "lowercaseLetterCharacterSet"],
  [Predefined.UppercaseLetter, "uppercaseLetterCharacterSet"],
  [Predefined.NonBase, "nonBaseCharacterSet"],
  [Predefined.Decomposable, "decomposableCharacterSet"],
  [Predefined.AlphaNumeric, "alphanumericCharacterSet"],
  [Predefined.Punctuation, "punctuationCharacterSet"],
  [Predefined.Illegal, "illegalCharacterSet"],
  [Predefined.CapitalizedLetter, "capitalizedLetterCharacterSet"],
  [Predefined.Symbol, "symbolCharacterSet"],
  [Predefined.Newline, "newlineCharacterSet"],
]);
const RANGE_WORDS = 2;

/** CFCharacterSet over the NSCharacterSet it is bridged to. */
export function characterSetFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const predefined = new Map<number, number>();
  const create = (selector: string, args: number[]): Promise<number> =>
    tools.copy(tools.cls(CHARACTER_SET), selector, args);
  const copyOf =
    (selector: string, owned = false): CoreFoundationFunction =>
    async (a) => {
      if (allocatorDenied(host, a(0))) return 0;
      return owned
        ? tools.pointer(await host.send(a(Argument.Second), selector))
        : tools.copy(a(Argument.Second), selector);
    };
  const member =
    (selector: string): CoreFoundationFunction =>
    async (a) =>
      Number(await host.send(a(0), selector, [a(Argument.Second)]));
  const edit =
    (selector: string, words: number): CoreFoundationFunction =>
    async (a) => {
      await host.send(
        a(0),
        selector,
        Array.from({ length: words }, (_, index) => a(Argument.Second + index)),
      );
    };
  const test =
    (selector: string): CoreFoundationFunction =>
    async (a) =>
      Number(await host.send(a(0), selector, [a(Argument.Second)]));
  return {
    _CFCharacterSetGetPredefined: async (a) => {
      const selector = PREDEFINED.get(a(0));
      if (!selector) return 0;
      const known = predefined.get(a(0));
      if (known) return known;
      const set = await create(selector, []);
      predefined.set(a(0), set);
      return set;
    },
    _CFCharacterSetCreateWithCharactersInRange: (a) =>
      allocatorDenied(host, a(0))
        ? 0
        : create("characterSetWithRange:", [a(Argument.Second), a(Argument.Third)]),
    _CFCharacterSetCreateWithCharactersInString: (a) =>
      allocatorDenied(host, a(0))
        ? 0
        : create("characterSetWithCharactersInString:", [a(Argument.Second)]),
    _CFCharacterSetCreateWithBitmapRepresentation: (a) =>
      allocatorDenied(host, a(0))
        ? 0
        : create("characterSetWithBitmapRepresentation:", [a(Argument.Second)]),
    _CFCharacterSetCreateMutable: async (a) => {
      if (allocatorDenied(host, a(0))) return 0;
      const set = host.alloc(tools.cls(MUTABLE_CHARACTER_SET));
      await host.send(set, "init");
      return set;
    },
    _CFCharacterSetCreateCopy: copyOf("copy", true),
    _CFCharacterSetCreateMutableCopy: copyOf("mutableCopy", true),
    _CFCharacterSetCreateInvertedSet: copyOf("invertedSet"),
    _CFCharacterSetCreateBitmapRepresentation: copyOf("bitmapRepresentation"),
    _CFCharacterSetIsCharacterMember: member("characterIsMember:"),
    _CFCharacterSetIsLongCharacterMember: member("longCharacterIsMember:"),
    _CFCharacterSetIsSupersetOfSet: test("isSupersetOfSet:"),
    _CFCharacterSetHasMemberInPlane: member("hasMemberInPlane:"),
    _CFCharacterSetAddCharactersInRange: edit("addCharactersInRange:", RANGE_WORDS),
    _CFCharacterSetRemoveCharactersInRange: edit("removeCharactersInRange:", RANGE_WORDS),
    _CFCharacterSetAddCharactersInString: edit("addCharactersInString:", 1),
    _CFCharacterSetRemoveCharactersInString: edit("removeCharactersInString:", 1),
    _CFCharacterSetUnion: edit("formUnionWithCharacterSet:", 1),
    _CFCharacterSetIntersect: edit("formIntersectionWithCharacterSet:", 1),
    _CFCharacterSetInvert: edit("invert", 0),
  };
}
