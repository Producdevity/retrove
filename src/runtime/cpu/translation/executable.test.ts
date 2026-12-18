import { describe, expect, it } from "vite-plus/test";
import { discoverExecutable, functionAt, functionStarts } from "./executable";
import { calleeStarts } from "./callees";
import { MaxCodeBytes } from "./layout";

const HEADER = 0x1000;
/** An MH_EXECUTE image with one __TEXT segment of `segmentBytes` holding __text at 0x2000. */
function image(segmentBytes: number) {
  const view = new DataView(new ArrayBuffer(0x200));
  const ascii = (at: number, text: string) =>
    new TextEncoder().encode(text).forEach((byte, index) => view.setUint8(at + index, byte));
  view.setUint32(0, 0xfeedface, true);
  view.setUint32(12, 2, true);
  view.setUint32(16, 1, true);
  const segment = 28;
  view.setUint32(segment, 1, true);
  view.setUint32(segment + 4, 56 + 68, true);
  ascii(segment + 8, "__TEXT");
  view.setUint32(segment + 24, HEADER, true);
  view.setUint32(segment + 28, segmentBytes, true);
  view.setUint32(segment + 48, 1, true);
  const section = segment + 56;
  ascii(section, "__text");
  view.setUint32(section + 32, 0x2000, true);
  view.setUint32(section + 36, 0x1000, true);
  const inside = (address: number, length: number) =>
    address >= HEADER && address + length <= HEADER + view.byteLength;
  return {
    word: (address: number) =>
      inside(address, 4) ? view.getUint32(address - HEADER, true) : undefined,
    read: (address: number, length: number) =>
      inside(address, length)
        ? new Uint8Array(view.buffer, address - HEADER, length)
        : new Uint8Array(length),
  };
}

describe("executable functions", () => {
  it("decodes ULEB128 function start deltas inside __text", () => {
    // header 0x1000; deltas 0x1000 -> 0x2000, 0x81 -> 0x2081 (Thumb), 0x7f -> 0x2100
    const bytes = new Uint8Array([0x80, 0x20, 0x81, 0x01, 0x7f, 0x00, 0x10]);
    expect(functionStarts(bytes, 0x1000, { start: 0x2000, end: 0x3000 })).toEqual([
      0x2000, 0x2081, 0x2100,
    ]);
  });
  it("finds the function for a PC and respects ARM/Thumb state", () => {
    const executable = {
      codeStart: 0x2000,
      codeEnd: 0x3000,
      ranges: [
        { start: 0x2000, end: 0x2080 },
        { start: 0x2081, end: 0x2100 },
        { start: 0x2100, end: 0x3000 },
      ],
    };
    expect(functionAt(executable, 0x2004)).toEqual({ start: 0x2000, end: 0x2080 });
    expect(functionAt(executable, 0x2091)).toEqual({ start: 0x2081, end: 0x2100 });
    expect(functionAt(executable, 0x2090)).toBeUndefined();
    expect(functionAt(executable, 0x3000)).toBeUndefined();
    expect(functionAt(undefined, 0x2000)).toBeUndefined();
  });
  it("lists direct BL targets and skips BLX immediates", () => {
    const words = new Map([
      [0x2000, 0xeb000002], // bl 0x2010
      [0x2004, 0xfa000002], // blx 0x2014
      [0x2008, 0xebfffffc], // bl 0x2000
    ]);
    expect(calleeStarts({ start: 0x2000, end: 0x200c }, (address) => words.get(address))).toEqual([
      0x2010, 0x2000,
    ]);
  });
  it("treats the rest of the __TEXT segment as code, within the index limit", () => {
    expect(discoverExecutable([HEADER], image(0x40_0000))).toMatchObject({
      codeStart: 0x2000,
      codeEnd: HEADER + 0x40_0000,
    });
    expect(discoverExecutable([HEADER], image(MaxCodeBytes + 0x2000))).toMatchObject({
      codeStart: 0x2000,
      codeEnd: 0x3000,
    });
  });
});
