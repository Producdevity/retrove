export const CompileFlag = {
  Extended: 0x1,
  IgnoreCase: 0x2,
  NoSubmatches: 0x4,
  Newline: 0x8,
  NoSpecial: 0x10,
  End: 0x20,
  Enhanced: 0x100,
} as const;
export const ExecuteFlag = { NotBeginning: 0x1, NotEnd: 0x2, StartEnd: 0x4 } as const;
export const ConvertFlag = { NameToNumber: 255, NumberToName: 0x100 } as const;
export const RegexCode = {
  Ok: 0,
  NoMatch: 1,
  BadPattern: 2,
  Collate: 3,
  CharacterType: 4,
  Escape: 5,
  SubexpressionReference: 6,
  Bracket: 7,
  Parenthesis: 8,
  Brace: 9,
  BadRepeat: 10,
  Range: 11,
  Space: 12,
  BadOperand: 13,
  Empty: 14,
  Assertion: 15,
  InvalidArgument: 16,
  IllegalSequence: 17,
} as const;
export const REPEAT_LIMIT = 255;
/** regex_t.re_magic: ('r' ^ 0200) << 8 | 'e'. */
export const REGEX_MAGIC = 0xf265;

export const REGEX_ERRORS: readonly { readonly name: string; readonly text: string }[] = [
  { name: "REG_OK", text: "no error" },
  { name: "REG_NOMATCH", text: "regexec() failed to match" },
  { name: "REG_BADPAT", text: "invalid regular expression" },
  { name: "REG_ECOLLATE", text: "invalid collating element" },
  { name: "REG_ECTYPE", text: "invalid character class" },
  { name: "REG_EESCAPE", text: "trailing backslash (\\)" },
  { name: "REG_ESUBREG", text: "invalid backreference number" },
  { name: "REG_EBRACK", text: "brackets ([ ]) not balanced" },
  { name: "REG_EPAREN", text: "parentheses not balanced" },
  { name: "REG_EBRACE", text: "braces not balanced" },
  { name: "REG_BADBR", text: "invalid repetition count(s)" },
  { name: "REG_ERANGE", text: "invalid character range" },
  { name: "REG_ESPACE", text: "out of memory" },
  { name: "REG_BADRPT", text: "repetition-operator operand invalid" },
  { name: "REG_EMPTY", text: "empty (sub)expression" },
  { name: "REG_ASSERT", text: '"can\'t happen" -- you found a bug' },
  { name: "REG_INVARG", text: "invalid argument to regex routine" },
  { name: "REG_ILLSEQ", text: "illegal byte sequence" },
];

export class RegexError extends Error {
  constructor(readonly code: number) {
    super(`Regular expression error ${code}`);
  }
}
