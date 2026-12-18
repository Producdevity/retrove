import { HEX_RADIX, numbers } from "./bytes";

const hex = (text: string): number[] =>
  text
    .trim()
    .split(/\s+/u)
    .map((value) => Number.parseInt(value, HEX_RADIX));

export const BLOCK = 8;
export const BLOCK_SIZE = BLOCK * BLOCK;
/** The last four rows of the chrominance table are all 99. */
const FLAT_CHROMA_ENTRIES = 32;
/** Natural index of each coefficient in zigzag order. */
export const ZIGZAG = numbers(
  "0 1 8 16 9 2 3 10 17 24 32 25 18 11 4 5 12 19 26 33 40 48 41 34 27 20 13 6 7 14 21 28 35 42 49 56 57 50 43 36 29 22 15 23 30 37 44 51 58 59 52 45 38 31 39 46 53 60 61 54 47 55 62 63",
);
/** The ITU T.81 Annex K quantization tables in natural order. */
export const LUMA_QUANT = numbers(`
  16 11 10 16 24 40 51 61  12 12 14 19 26 58 60 55  14 13 16 24 40 57 69 56  14 17 22 29 51 87 80 62
  18 22 37 56 68 109 103 77  24 35 55 64 81 104 113 92  49 64 78 87 103 121 120 101  72 92 95 98 112 100 103 99`);
export const CHROMA_QUANT = numbers(`
  17 18 24 47 99 99 99 99  18 21 26 66 99 99 99 99  24 26 56 99 99 99 99 99  47 66 99 99 99 99 99 99
  ${"99 ".repeat(FLAT_CHROMA_ENTRIES)}`);

export interface HuffmanSpec {
  /** Number of codes of each length from 1 to 16. */
  readonly counts: readonly number[];
  readonly symbols: readonly number[];
}
export const DC_LUMA: HuffmanSpec = {
  counts: numbers("0 1 5 1 1 1 1 1 1 0 0 0 0 0 0 0"),
  symbols: numbers("0 1 2 3 4 5 6 7 8 9 10 11"),
};
export const DC_CHROMA: HuffmanSpec = {
  counts: numbers("0 3 1 1 1 1 1 1 1 1 1 0 0 0 0 0"),
  symbols: numbers("0 1 2 3 4 5 6 7 8 9 10 11"),
};
export const AC_LUMA: HuffmanSpec = {
  counts: numbers("0 2 1 3 3 2 4 3 5 5 4 4 0 0 1 125"),
  symbols: hex(`
  01 02 03 00 04 11 05 12 21 31 41 06 13 51 61 07 22 71 14 32 81 91 a1 08 23 42 b1 c1 15 52 d1 f0
  24 33 62 72 82 09 0a 16 17 18 19 1a 25 26 27 28 29 2a 34 35 36 37 38 39 3a 43 44 45 46 47 48 49
  4a 53 54 55 56 57 58 59 5a 63 64 65 66 67 68 69 6a 73 74 75 76 77 78 79 7a 83 84 85 86 87 88 89
  8a 92 93 94 95 96 97 98 99 9a a2 a3 a4 a5 a6 a7 a8 a9 aa b2 b3 b4 b5 b6 b7 b8 b9 ba c2 c3 c4 c5
  c6 c7 c8 c9 ca d2 d3 d4 d5 d6 d7 d8 d9 da e1 e2 e3 e4 e5 e6 e7 e8 e9 ea f1 f2 f3 f4 f5 f6 f7 f8
  f9 fa`),
};
export const AC_CHROMA: HuffmanSpec = {
  counts: numbers("0 2 1 2 4 4 3 4 7 5 4 4 0 1 2 119"),
  symbols: hex(`
  00 01 02 03 11 04 05 21 31 06 12 41 51 07 61 71 13 22 32 81 08 14 42 91 a1 b1 c1 09 23 33 52 f0
  15 62 72 d1 0a 16 24 34 e1 25 f1 17 18 19 1a 26 27 28 29 2a 35 36 37 38 39 3a 43 44 45 46 47 48
  49 4a 53 54 55 56 57 58 59 5a 63 64 65 66 67 68 69 6a 73 74 75 76 77 78 79 7a 82 83 84 85 86 87
  88 89 8a 92 93 94 95 96 97 98 99 9a a2 a3 a4 a5 a6 a7 a8 a9 aa b2 b3 b4 b5 b6 b7 b8 b9 ba c2 c3
  c4 c5 c6 c7 c8 c9 ca d2 d3 d4 d5 d6 d7 d8 d9 da e2 e3 e4 e5 e6 e7 e8 e9 ea f2 f3 f4 f5 f6 f7 f8
  f9 fa`),
};
