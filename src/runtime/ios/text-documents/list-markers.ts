import type { TabStop } from "../uikit/text/layout";

/** How far each list moves its items in. */
export const LIST_INDENT = 36;
/** Where the marker of a list starts. */
const MARKER_POSITION = 11;
const LETTERS = 26;
const LETTER_A = 65;
const ROMAN: Readonly<Record<string, number>> = {
  ...{ M: 1000, CM: 900, D: 500, CD: 400, C: 100, XC: 90, L: 50, XL: 40 },
  ...{ X: 10, IX: 9, V: 5, IV: 4, I: 1 },
};
const BULLETS: Readonly<Record<string, string>> = { disc: "•", circle: "◦", square: "▪" };
const NESTED = ["disc", "circle", "square"] as const;

function letters(number: number): string {
  let text = "";
  for (let left = number; left > 0; left = Math.floor((left - 1) / LETTERS))
    text = String.fromCharCode(LETTER_A + ((left - 1) % LETTERS)) + text;
  return text;
}
function roman(number: number): string {
  let left = number,
    text = "";
  for (const [digits, value] of Object.entries(ROMAN))
    for (; left >= value; left -= value) text += digits;
  return text;
}
const NUMBERS: Readonly<Record<string, (number: number) => string>> = {
  decimal: String,
  "1": String,
  A: letters,
  I: roman,
  a: (number) => letters(number).toLowerCase(),
  i: (number) => roman(number).toLowerCase(),
  "upper-alpha": letters,
  "upper-latin": letters,
  "upper-roman": roman,
  "lower-alpha": (number) => letters(number).toLowerCase(),
  "lower-latin": (number) => letters(number).toLowerCase(),
  "lower-roman": (number) => roman(number).toLowerCase(),
};
/** The text in front of an item. */
export function listMarker(kind: string, ordered: boolean, depth: number, number: number): string {
  if (kind === "none") return "";
  const bullet = BULLETS[kind.toLowerCase()];
  if (bullet) return bullet;
  const numbered = NUMBERS[kind] ?? (ordered ? String : undefined);
  if (numbered) return `${numbered(number)}.`;
  return BULLETS[NESTED[Math.min(depth, NESTED.length) - 1] ?? "disc"] ?? "";
}
/** The stops of the two tabs around the marker. */
export function markerStops(left: number, depth: number): TabStop[] {
  const start = left + (depth - 1) * LIST_INDENT;
  return [
    { location: start + MARKER_POSITION, alignment: 0 },
    { location: start + LIST_INDENT, alignment: 0 },
  ];
}
