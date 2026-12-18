import { DEFAULT_LEVEL, DEFAULT_STRATEGY } from "./codes";

export const GzMode = { Read: "read", Write: "write", Append: "append" } as const;
export type GzMode = (typeof GzMode)[keyof typeof GzMode];

export interface ParsedMode {
  readonly mode: GzMode;
  readonly level: number;
  readonly strategy: number;
}

const Strategy = { Filtered: 1, HuffmanOnly: 2, Rle: 3, Fixed: 4 } as const;
const DIGIT_ZERO = 48;
const DIGIT_NINE = 57;

function strategyFor(character: string): number | undefined {
  switch (character) {
    case "f":
      return Strategy.Filtered;
    case "h":
      return Strategy.HuffmanOnly;
    case "R":
      return Strategy.Rle;
    case "F":
      return Strategy.Fixed;
    default:
      return undefined;
  }
}

/** The mode string of gzopen: r, w or a, then a level digit, a strategy letter and b. */
export function parseMode(text: string): ParsedMode | undefined {
  let mode: GzMode | undefined;
  let level = DEFAULT_LEVEL;
  let strategy = DEFAULT_STRATEGY;
  for (const character of text) {
    const code = character.charCodeAt(0);
    if (code >= DIGIT_ZERO && code <= DIGIT_NINE) level = code - DIGIT_ZERO;
    else if (character === "+") return undefined;
    else if (character === "r") mode = GzMode.Read;
    else if (character === "w") mode = GzMode.Write;
    else if (character === "a") mode = GzMode.Append;
    else strategy = strategyFor(character) ?? strategy;
  }
  return mode === undefined ? undefined : { mode, level, strategy };
}
