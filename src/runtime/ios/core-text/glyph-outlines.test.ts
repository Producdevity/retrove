import { describe, expect, test } from "vite-plus/test";
import { CharstringRunner } from "./cff-program";
import { FontFileReader } from "./font-file";

const words = (...values: number[]) =>
  values.flatMap((value) => [(value >> 8) & 0xff, value & 0xff]);
/** A font file made of the given tables. */
function font(tables: Record<string, readonly number[]>): Uint8Array {
  const entries = Object.entries(tables),
    head = [...words(0, 1, entries.length), 0, 0, 0, 0, 0, 0],
    body: number[] = [];
  const start = head.length + entries.length * 16;
  for (const [tag, bytes] of entries) {
    head.push(...Array.from(tag, (character) => character.charCodeAt(0)), 0, 0, 0, 0);
    head.push(...words(0, start + body.length, 0, bytes.length));
    body.push(...bytes);
  }
  return Uint8Array.from([...head, ...body]);
}
/** A triangle of three on-curve points, then a curve between two of them, then a composite. */
const triangle = [
  ...words(1, 0, 0, 100, 100, 2, 0),
  ...[1, 1, 1],
  ...words(0, 100, -50, 0, 0, 100),
  0,
];
const curve = [...words(1, 0, 0, 100, 100, 2, 0), 1, 0, 1, ...words(0, 50, 50, 0, 100, -100), 0];
const composite = [...words(-1, 0, 0, 0, 0), ...words(0x000b, 0, 10, -20, 0x2000)];
const glyphs = [triangle, curve, composite];
const offsets = glyphs.reduce<number[]>(
  (found, glyph) => [...found, (found.at(-1) ?? 0) + glyph.length / 2],
  [0],
);
const file = font({
  head: [...words(...Array.from({ length: 25 }, () => 0)), ...words(0, 0)],
  maxp: [0, 0, 0, 0, ...words(glyphs.length)],
  loca: words(...offsets),
  glyf: glyphs.flat(),
});

describe("TrueType outlines", () => {
  const reader = new FontFileReader(file);
  test("lines, curves and the start point", () => {
    expect(reader.outline(0)).toEqual([
      { op: "move", to: [0, 0] },
      { op: "line", to: [100, 0] },
      { op: "line", to: [50, 100] },
      { op: "line", to: [0, 0] },
      { op: "close" },
    ]);
    expect(reader.outline(1)).toEqual([
      { op: "move", to: [0, 0] },
      { op: "quad", control: [50, 100], to: [100, 0] },
      { op: "line", to: [0, 0] },
      { op: "close" },
    ]);
  });
  test("a composite scales and moves its part", () => {
    expect(reader.outline(2)?.slice(0, 3)).toEqual([
      { op: "move", to: [10, -20] },
      { op: "line", to: [60, -20] },
      { op: "line", to: [35, 30] },
    ]);
    expect(reader.outline(3)).toBeUndefined();
  });
});

describe("Type 2 charstrings", () => {
  const byte = (value: number) => value + 139;
  const run = (...code: number[]) => {
    const runner = new CharstringRunner([], []);
    runner.run(Uint8Array.from(code));
    return runner.segments;
  };
  test("the width goes before the first move, and lines take turns", () => {
    // width 7, 10 20 rmoveto, 30 40 hlineto, endchar
    expect(run(byte(7), byte(10), byte(20), 21, byte(30), byte(40), 6, 14)).toEqual([
      { op: "move", to: [10, 20] },
      { op: "line", to: [40, 20] },
      { op: "line", to: [40, 60] },
      { op: "close" },
    ]);
  });
  test("hint masks are skipped and curves follow their axes", () => {
    // 1 2 hstemhm 3 4 hintmask, 0 hmoveto, 10 20 30 40 hvcurveto
    expect(
      run(...[1, 2].map(byte), 18, ...[3, 4].map(byte), 19, 0xff, byte(0), 22).concat(
        run(byte(0), 22, ...[10, 20, 30, 40].map(byte), 31, 14),
      ),
    ).toEqual([
      { op: "move", to: [0, 0] },
      { op: "move", to: [0, 0] },
      { op: "curve", first: [10, 0], second: [30, 30], to: [30, 70] },
      { op: "close" },
    ]);
  });
});
