import { expect, test } from "vite-plus/test";
import { code, constantText, dictionary, guestMedia } from "../testing/test-host";
import type { MediaFixture } from "../../../../../tests/objc/media-fixture.mjs";

type Tree = { readonly [name: string]: number | string | Tree };
const PREFIX = "kCMTextFormatDescription";

/** Extensions of a text description; names lack their prefix, and digits are plain keys. */
async function tree(x: MediaFixture, values: Tree): Promise<number> {
  const entries: Record<string, number> = {};
  for (const [name, value] of Object.entries(values)) {
    const key = /^\d/.test(name) ? name : await constantText(x, `${PREFIX}${name}`);
    if (typeof value === "string") entries[key] = await x.str(value);
    else if (typeof value === "number") entries[key] = await x.number(value);
    else entries[key] = await tree(x, value);
  }
  return dictionary(x, entries);
}
const call = (x: MediaFixture, name: string, ...args: number[]) =>
  x.status(`_CMTextFormatDescription${name}`, ...args);
const floats = (x: MediaFixture, at: number, count: number): number[] => [
  ...new Float32Array(Uint8Array.from(x.get(at, count * 4)).buffer),
];
const DOUBLE_HUNDRED = 0x43480000;

test("a text description gives its style, box and fonts", async (t) => {
  const x = await guestMedia(t);
  const extensions = await tree(x, {
    Extension_DisplayFlags: 0x20,
    Extension_HorizontalJustification: 1,
    Extension_VerticalJustification: -1,
    Extension_DefaultTextBox: { Rect_Left: 10, Rect_Top: 20, Rect_Right: 110, Rect_Bottom: 60 },
    Extension_FontTable: { "3": "Helvetica" },
    Extension_DefaultStyle: {
      ...{ Style_Font: 3, Style_FontFace: 5, Style_FontSize: 18 },
      Style_ForegroundColor: { Color_Red: 255, Color_Green: 0, Color_Blue: 51, Color_Alpha: 255 },
    },
  });
  const format = await x.create(
    ...(["_CMFormatDescriptionCreate", 0, code("text"), code("tx3g"), extensions] as const),
  );
  const out = x.heap.zero(16),
    bytes = x.heap.zero(16);
  expect(await call(x, "GetDisplayFlags", format, out)).toBe(0);
  expect(x.read(out)).toBe(0x20);
  expect(await call(x, "GetJustification", format, bytes, bytes + 1)).toBe(0);
  expect(x.get(bytes, 2)).toEqual([1, 0xff]);
  expect(await call(x, "GetDefaultTextBox", format, 1, DOUBLE_HUNDRED, out)).toBe(0);
  expect(floats(x, out, 4)).toEqual([10, 20, 100, 40]);
  expect(await call(x, "GetDefaultTextBox", format, 0, DOUBLE_HUNDRED, out)).toBe(0);
  expect(floats(x, out, 4)).toEqual([10, 140, 100, 40]);
  const size = x.heap.zero(4),
    pointers = [bytes, bytes + 2, bytes + 3, bytes + 4, size, out];
  expect(await call(x, "GetDefaultStyle", format, ...pointers)).toBe(0);
  expect(x.get(bytes, 5)).toEqual([3, 0, 1, 0, 1]);
  expect(floats(x, size, 1)).toEqual([18]);
  expect(floats(x, out, 4).map((value) => Math.round(value * 255))).toEqual([255, 0, 51, 255]);
  const name = await x.create("_CMTextFormatDescriptionGetFontName", format, 3);
  expect(await x.text(name)).toBe("Helvetica");
  expect(await x.create("_CMTextFormatDescriptionGetFontName", format, 4)).toBe(-12718);
  const bare = await x.create("_CMFormatDescriptionCreate", 0, code("text"), code("tx3g"), 0);
  expect(await call(x, "GetDisplayFlags", bare, out)).toBe(-12718);
  expect(await call(x, "GetDefaultStyle", bare, ...pointers)).toBe(-12718);
});
