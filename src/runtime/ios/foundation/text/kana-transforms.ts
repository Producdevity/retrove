/** The ICU 52 Hiragana-Katakana and Fullwidth-Halfwidth transliterators, in both directions. */
const VOICED = "\u3099";
const SEMI_VOICED = "\u309a";
/** Distance between a hiragana letter and its katakana twin. */
const KANA_OFFSET = 0x60;
const SHARED_KANA = /[ぁ-ゔゝゞ]/gu;
const SHARED_KATAKANA = /[ァ-ヴヽヾ]/gu;
/** Katakana with a voicing mark whose hiragana needs a combining one. */
const COMBINED: readonly (readonly [string, string])[] = [
  ["ヷ", `わ${VOICED}`],
  ["ヸ", `ゐ${VOICED}`],
  ["ヹ", `ゑ${VOICED}`],
  ["ヺ", `を${VOICED}`],
];
const SMALL: Readonly<Record<string, string>> = { ヵ: "か", ヶ: "け" };
const KANA_RUN = /[\p{ASCII}、。\u3099-゜ァ-ー｡-ﾟ\p{Script=Hiragana}\p{Script=Katakana}\p{Mn}]+/gu;
/** The vowel a prolonged sound mark stands for after each hiragana letter. */
const VOWELS: readonly (readonly [vowel: string, letters: string])[] = [
  ["あ", "ぁあかがさざただなはばぱまゃやらゎわ"],
  ["い", "ぃいきぎしじちぢにひびぴみりゐ"],
  ["う", "ぅうくぐすずっつづぬふぶぷむゅゆるゔ"],
  ["え", "ぇえけげせぜてでねへべぺめれゑ"],
  ["お", "ぉおこごそぞとどのほぼぽもょよろを"],
];
const PROLONGED = "ー";
const vowelAfter = (letter: string): string | undefined =>
  letter ? VOWELS.find(([, letters]) => letters.includes(letter))?.[0] : undefined;
const shifted = (letter: string, distance: number): string =>
  String.fromCharCode(letter.charCodeAt(0) + distance);

export function hiraganaToKatakana(text: string): string {
  return text.replace(KANA_RUN, (run) => {
    let result = run.normalize("NFKC");
    for (const [katakana, hiragana] of COMBINED) result = result.replaceAll(hiragana, katakana);
    return result.replace(SHARED_KANA, (letter) => shifted(letter, KANA_OFFSET));
  });
}
export function katakanaToHiragana(text: string): string {
  return text.replace(KANA_RUN, (run) => {
    let result = run.normalize("NFKC");
    for (const [katakana, hiragana] of COMBINED) result = result.replaceAll(katakana, hiragana);
    result = result
      .replace(/[ヵヶ]/gu, (letter) => SMALL[letter] ?? letter)
      .replace(SHARED_KATAKANA, (letter) => shifted(letter, -KANA_OFFSET));
    let output = "";
    for (const letter of result)
      output += (letter === PROLONGED && vowelAfter(output.slice(-1))) || letter;
    return output;
  });
}

const FullAscii = { First: 0xff01, Last: 0xff5e } as const;
const HalfForms = { First: 0xff61, Last: 0xffee } as const;
const FULL_TO_ASCII = 0xfee0;
/** Pairs compatibility normalization does not give: the macron and the ideographic space. */
const IRREGULAR: readonly (readonly [full: string, half: string])[] = [
  ["\uffe3", "\u00af"],
  ["\u3000", " "],
];
const FULL_SYMBOLS = "￠￡￢￤￥￦";
function widthTable(): ReadonlyMap<string, string> {
  const table = new Map<string, string>(IRREGULAR);
  for (let code: number = FullAscii.First; code <= FullAscii.Last; code++)
    table.set(String.fromCharCode(code), String.fromCharCode(code - FULL_TO_ASCII));
  for (const symbol of FULL_SYMBOLS) table.set(symbol, symbol.normalize("NFKC"));
  for (let code: number = HalfForms.First; code <= HalfForms.Last; code++) {
    const half = String.fromCharCode(code);
    const full = half.normalize("NFKC");
    if (full !== half && !FULL_SYMBOLS.includes(half) && !table.has(half)) table.set(full, half);
  }
  return table;
}
let toHalf: ReadonlyMap<string, string> | undefined;
let toFull: ReadonlyMap<string, string> | undefined;

export function fullwidthToHalfwidth(text: string): string {
  const table = (toHalf ??= widthTable());
  return Array.from(text, (character) => {
    const direct = table.get(character);
    if (direct !== undefined) return direct;
    const [base = "", mark = ""] = character.normalize("NFD");
    const half = mark === VOICED || mark === SEMI_VOICED ? table.get(base) : undefined;
    return half === undefined ? character : half + (table.get(mark) ?? mark);
  }).join("");
}
export function halfwidthToFullwidth(text: string): string {
  const table = (toFull ??= new Map(
    Array.from((toHalf ??= widthTable()), ([full, half]) => [half, full]),
  ));
  return text.replace(/.[ﾞﾟ]?/gsu, (group) => {
    const wide = Array.from(group, (character) => table.get(character) ?? character);
    const joined = wide.join("");
    const composed = joined.normalize("NFC");
    return wide[0] !== group.charAt(0) && composed.length === 1 ? composed : joined;
  });
}
