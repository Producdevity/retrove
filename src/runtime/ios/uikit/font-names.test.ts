import { expect, test } from "vite-plus/test";
import { fontNames } from "./font-names";
const NONE = { postScript: [], full: [], family: [] };
function font(id = 6): Uint8Array {
  const text = "Example-Bold";
  const bytes = new Uint8Array(46 + text.length * 2),
    view = new DataView(bytes.buffer);
  view.setUint16(4, 1);
  view.setUint32(12, 0x6e616d65);
  view.setUint32(20, 28);
  view.setUint32(24, bytes.length - 28);
  view.setUint16(30, 1);
  view.setUint16(32, 18);
  view.setUint16(34, 3);
  view.setUint16(36, 1);
  view.setUint16(38, 0x0409);
  view.setUint16(40, id);
  view.setUint16(42, text.length * 2);
  view.setUint16(44, 0);
  Array.from(text).forEach((character, index) =>
    view.setUint16(46 + index * 2, character.charCodeAt(0)),
  );
  return bytes;
}
test("reads an OpenType PostScript name from a bounded table", () => {
  expect(fontNames(font())).toEqual({ ...NONE, postScript: ["Example-Bold"] });
});
test("tells PostScript, full and family names apart", () => {
  expect(fontNames(font(4))).toEqual({ ...NONE, full: ["Example-Bold"] });
  expect(fontNames(font(1))).toEqual({ ...NONE, family: ["Example-Bold"] });
  expect(fontNames(font(2))).toEqual(NONE);
});
test("leaves out names that cannot be read, even when they lie inside the font", () => {
  const bytes = font();
  new DataView(bytes.buffer).setUint32(24, 18);
  expect(fontNames(bytes)).toEqual(NONE);
  expect(fontNames(font().subarray(0, 34))).toEqual(NONE);
  expect(fontNames(new Uint8Array(3))).toEqual(NONE);
});
