import { expect, it } from "vite-plus/test";
import { transformText, type Transform } from "../core-foundation/core-symbols";
import { transformString } from "./string-transforms";

const forward = (text: string, transform: Transform) =>
  transformString(text, transformText(transform), false);
const reverse = (text: string, transform: Transform) =>
  transformString(text, transformText(transform), true);

it("strips combining marks and only true diacritics", () => {
  expect(forward("Crème Brûlée Ångström", "StripCombiningMarks")).toBe("Creme Brulee Angstrom");
  expect(forward("Crème Brûlée", "StripDiacritics")).toBe("Creme Brulee");
  // A voicing mark and a virama are combining marks but not removable diacritics.
  expect(forward("がक्", "StripDiacritics")).toBe("がक्");
  expect(forward("がक्", "StripCombiningMarks")).toBe("かक");
  expect(forward("≠", "StripDiacritics")).toBe("≠");
  expect(reverse("e\u0301", "StripDiacritics")).toBe("é");
});
it("converts kana both ways, spelling out prolonged vowels in hiragana", () => {
  expect(forward("ひらがな ゔわ\u3099 漢字ｶﾞ", "HiraganaKatakana")).toBe("ヒラガナ ヴヷ 漢字ガ");
  expect(reverse("カタカナ ヴヵ ラーメン スーパーー", "HiraganaKatakana")).toBe(
    "かたかな ゔか らあめん すうぱああ",
  );
});
it("converts widths both ways, splitting and joining voicing marks", () => {
  expect(forward("Ａｂ１！　ガパヴ。￣漢", "FullwidthHalfwidth")).toBe("Ab1! ｶﾞﾊﾟｳﾞ｡¯漢");
  expect(reverse("Ab1! ｶﾞﾊﾟｳﾞ｡¯ｱﾞé", "FullwidthHalfwidth")).toBe("Ａｂ１！　ガパヴ。￣ア\u3099é");
  expect(forward("がヸ", "FullwidthHalfwidth")).toBe("がヸ");
});
it("escapes everything but printable ASCII as XML character references", () => {
  expect(forward("a&é😀\n", "ToXMLHex")).toBe("a&&#xE9;&#x1F600;&#xA;");
  expect(reverse("&#xe9;&#x1F600;&#x110000;&amp;", "ToXMLHex")).toBe("é😀&#x110000;&amp;");
});
it("leaves Latin text alone and refuses scripts it has no rules for", () => {
  expect(forward("Señor 42", "ToLatin")).toBe("Señor 42");
  expect(() => forward("你好", "ToLatin")).toThrow("not implemented");
  expect(() => transformString("a", "Any-Hex", false)).toThrow("not implemented");
});
