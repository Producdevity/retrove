type Range = readonly [first: number, last: number];

/** How an encoding differs from the browser's encoding with the nearest label. */
export interface Variant {
  readonly label: string;
  /** The most bytes one character takes. */
  readonly longest: number;
  /** First bytes that need another byte. */
  readonly leads: readonly Range[];
  /** Whether 0x80..0x9F are the C1 control characters rather than unassigned. */
  readonly controls?: boolean;
  readonly privateUse?: boolean;
  /** Whether the encoding has only the part of the code page whose bytes are all from 0xA1 up. */
  readonly euc?: boolean;
  /** Rows that repeat characters or belong to an extension, and are read but never written. */
  readonly readOnly?: readonly Range[];
  /** Characters with two places of which the later one is written. */
  readonly lastPlace?: string;
  /** Places that differ from the browser's: a code point, or -2 where there is no character. */
  readonly replace?: ReadonlyMap<number, number>;
  /** Characters written like another one, in pairs. */
  readonly aliases?: string;
}

const NONE = -2;
const HEX = 16;
/** Ranges written like "81-9f e0-fc". */
const ranges = (text: string): Range[] =>
  text.split(" ").map((range) => {
    const [first = "", last = first] = range.split("-");
    return [Number.parseInt(first, HEX), Number.parseInt(last, HEX)];
  });
/** Places written like "5c¥", their bytes and then the character; no character means none. */
const places = (text: string): (readonly [number, number])[] =>
  text.split(" ").map((entry) => {
    const [, place = "", character = ""] = /^([\da-f]+)(.?)$/u.exec(entry) ?? [];
    return [Number.parseInt(place, HEX), character.codePointAt(0) ?? NONE] as const;
  });

const FULL_LEADS = ranges("81-fe");
const EUC_LEADS = ranges("a1-fe");
/** JIS and Microsoft assign different characters to the same six places. */
const JIS_IN_SHIFT_JIS = "8160\u301c 8161\u2016 817c\u2212 8191\u00a2 8192\u00a3 81ca\u00ac";
const JIS_IN_EUC = "a1c1\u301c a1c2\u2016 a1dd\u2212 a1f1\u00a2 a1f2\u00a3 a2cc\u00ac";
/** Each written as the other: JIS characters as Microsoft's, and Microsoft's as those of JIS. */
const JIS_ALIASES = "\u301c\uff5e\u2016\u2225\u2212\uff0d\u00a2\uffe0\u00a3\uffe1\u00ac\uffe2";
const MICROSOFT_ALIASES =
  "\uff5e\u301c\u2225\u2016\uff0d\u2212\uffe0\u00a2\uffe1\u00a3\uffe2\u00ac";
/** Half-width places past the last katakana, where some platforms put second copies. */
const PAST_KATAKANA = "8ee0 8ee1 8ee2";
const EURO_PLACE = "80";
/** ISO 8859-9 is ISO 8859-1 with six Turkish letters. */
const TURKISH = "d0\u011e dd\u0130 de\u015e f0\u011f fd\u0131 fe\u015f";
const HIGH_HALF = 0x80;

const single = (label: string): Variant => ({ label, longest: 1, leads: [] });
const isoPart = (part: string): Variant => ({ ...single(`iso-8859-${part}`), controls: true });
const double = (label: string, leads: readonly Range[]): Variant => ({ label, longest: 2, leads });
const CP932: Variant = {
  ...double("shift_jis", ranges("81-9f e0-fc")),
  privateUse: true,
  readOnly: ranges("ed-ee"),
};
const EUC_JP: Variant = {
  label: "euc-jp",
  longest: 3,
  leads: ranges("8e-8f a1-fe"),
  replace: new Map(places(PAST_KATAKANA)),
};
const MULTIBYTE = {
  /** Microsoft's code page 932, and its form with JIS's choice for six characters. */
  cp932: { ...CP932, aliases: JIS_ALIASES },
  "cp932-jis": { ...CP932, replace: new Map(places(JIS_IN_SHIFT_JIS)), aliases: MICROSOFT_ALIASES },
  /** Shift_JIS of the standard itself: a yen sign for the backslash and no vendor characters. */
  "shift-jis-strict": {
    ...CP932,
    leads: ranges("81-84 88-9f e0-ea f0-f9"),
    readOnly: ranges("85-87 eb-ef fa-fc"),
    replace: new Map(places(`5c\u00a5 7e\u203e ${JIS_IN_SHIFT_JIS}`)),
  },
  "euc-jp": { ...EUC_JP, aliases: JIS_ALIASES },
  "euc-jp-jis": { ...EUC_JP, replace: new Map(places(`${PAST_KATAKANA} ${JIS_IN_EUC}`)) },
  gbk: double("gbk", FULL_LEADS),
  gb2312: { ...double("gbk", EUC_LEADS), euc: true, replace: new Map(places(EURO_PLACE)) },
  gb18030: {
    label: "gb18030",
    longest: 4,
    leads: FULL_LEADS,
    controls: true,
    privateUse: true,
    replace: new Map(places(EURO_PLACE)),
  },
  big5: {
    ...double("big5", FULL_LEADS),
    readOnly: ranges("81-a0"),
    lastPlace: "═╞╡╪卅十",
    aliases: "\u00a2\uffe0\u00a3\uffe1\u00a5\uffe5",
  },
  "euc-kr": { ...double("euc-kr", EUC_LEADS), euc: true },
  cp949: double("euc-kr", FULL_LEADS),
} satisfies Record<string, Variant>;

const SINGLE = {
  "iso-8859-2": isoPart("2"),
  "iso-8859-3": isoPart("3"),
  "iso-8859-4": isoPart("4"),
  "iso-8859-5": isoPart("5"),
  "iso-8859-6": isoPart("6"),
  "iso-8859-7": isoPart("7"),
  "iso-8859-8": isoPart("8"),
  "iso-8859-9": {
    ...single("windows-1254"),
    replace: new Map([
      ...Array.from({ length: HIGH_HALF }, (_, index) => {
        const code = index + HIGH_HALF;
        return [code, code] as const;
      }),
      ...places(TURKISH),
    ]),
  },
  "iso-8859-10": isoPart("10"),
  "iso-8859-13": isoPart("13"),
  "iso-8859-14": isoPart("14"),
  "iso-8859-15": isoPart("15"),
  "iso-8859-16": isoPart("16"),
  "windows-1250": single("windows-1250"),
  "windows-1251": single("windows-1251"),
  "windows-1252": single("windows-1252"),
  "windows-1253": single("windows-1253"),
  "windows-1254": single("windows-1254"),
  "windows-1255": single("windows-1255"),
  "windows-1256": single("windows-1256"),
  "windows-1257": single("windows-1257"),
  "windows-1258": single("windows-1258"),
  "windows-874": single("windows-874"),
  ibm866: single("ibm866"),
  "koi8-r": single("koi8-r"),
  "koi8-u": single("koi8-u"),
  macintosh: { ...single("macintosh"), privateUse: true },
  "x-mac-cyrillic": single("x-mac-cyrillic"),
} satisfies Record<string, Variant>;

export type CharsetName = keyof typeof MULTIBYTE | keyof typeof SINGLE;
export const VARIANTS: Readonly<Record<CharsetName, Variant>> = { ...MULTIBYTE, ...SINGLE };
