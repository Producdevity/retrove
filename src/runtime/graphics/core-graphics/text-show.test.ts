import { describe, expect, test } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import { InstalledFonts } from "../fonts/installed";
import { quartzKit } from "./quartz-test-kit";
import { textImports } from "./text";
import type { TextCanvas } from "./text-draw";

const f = floatBits;
const CHAR_WIDTH = 10;

class Metrics implements TextMetrics {
  readonly actualBoundingBoxAscent = 0;
  readonly actualBoundingBoxDescent = 0;
  readonly actualBoundingBoxLeft = 0;
  readonly actualBoundingBoxRight = 0;
  readonly alphabeticBaseline = 0;
  readonly emHeightAscent = 0;
  readonly emHeightDescent = 0;
  readonly fontBoundingBoxAscent = 0;
  readonly fontBoundingBoxDescent = 0;
  readonly hangingBaseline = 0;
  readonly ideographicBaseline = 0;
  constructor(readonly width: number) {}
}

function setup() {
  const kit = quartzKit();
  const calls: string[] = [];
  const canvas: TextCanvas = {
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    letterSpacing: "0px",
    fillRect: () => undefined,
    textAlign: "left",
    textBaseline: "alphabetic",
    measureText: (text) => new Metrics(text.length * CHAR_WIDTH),
    fillText: (text, x) => void calls.push(`fill ${text}@${x}`),
    strokeText: (text, x) => void calls.push(`stroke ${text}@${x}`),
    save: () => undefined,
    restore: () => undefined,
    translate: (x, y) => void calls.push(`translate ${x},${y}`),
    scale: () => undefined,
    transform: () => undefined,
  };
  const names = new Map<number, string>();
  const text = textImports({
    ...kit.memory,
    readBytes: (pointer, length) => kit.cpu.read(pointer, length),
    writeWord: () => undefined,
    readString: (pointer) => names.get(pointer) ?? "",
    providerBytes: () => undefined,
    text: (pointer) => names.get(pointer) ?? "",
    fonts: new InstalledFonts(),
    paint: (_context, draw) => {
      draw(canvas);
      return true;
    },
  });
  const string = (value: string) => {
    const bytes = Uint8Array.from(Array.from(value, (character) => character.charCodeAt(0)));
    const address = kit.heap.zero(bytes.length + 1);
    kit.cpu.write(address, bytes);
    names.set(address, value);
    return address;
  };
  return { kit, calls, canvas, text, string };
}

describe("CGContextShowText", () => {
  test("ShowTextAtPoint draws at the point and advances the text position", async () => {
    const { kit, calls, canvas, text, string } = setup();
    const context = 0x10;
    await text.imports._CGContextSelectFont?.(kit.args(context, string("Helvetica"), f(20), 1));
    text.imports._CGContextShowTextAtPoint?.(kit.args(context, f(5), f(7), string("abc"), 3));
    expect(calls).toEqual(["translate 5,7", "fill abc@0"]);
    expect(text.state(context)).toMatchObject({ x: 5 + 3 * CHAR_WIDTH, y: 7, size: 20 });
    expect(canvas.font).toContain("20px");
    expect(canvas.font).toContain("Helvetica");
    calls.length = 0;
    text.imports._CGContextShowText?.(kit.args(context, string("de"), 2));
    expect(calls).toEqual([`translate ${5 + 3 * CHAR_WIDTH},7`, "fill de@0"]);
    expect(text.state(context).x).toBe(5 + 5 * CHAR_WIDTH);
  });

  test("character spacing is added after every character", async () => {
    const { kit, calls, text, string } = setup();
    const context = 0x11;
    await text.imports._CGContextSelectFont?.(kit.args(context, string("Helvetica"), f(12), 1));
    text.imports._CGContextSetCharacterSpacing?.(kit.args(context, f(2)));
    text.imports._CGContextShowTextAtPoint?.(kit.args(context, f(0), f(0), string("ab"), 2));
    expect(calls).toEqual(["translate 0,0", "fill a@0", `fill b@${CHAR_WIDTH + 2}`]);
    expect(text.state(context).x).toBe(2 * (CHAR_WIDTH + 2));
  });

  test("text is drawn only when a font is selected, and stroke mode strokes", async () => {
    const { kit, calls, text, string } = setup();
    const context = 0x12;
    text.imports._CGContextShowText?.(kit.args(context, string("ab"), 2));
    expect(calls).toEqual([]);
    await text.imports._CGContextSelectFont?.(kit.args(context, string("Helvetica"), f(12), 1));
    text.imports._CGContextSetTextDrawingMode?.(kit.args(context, 1));
    text.imports._CGContextShowText?.(kit.args(context, string("ab"), 2));
    expect(calls).toEqual(["translate 0,0", "stroke ab@0"]);
  });

  test("bytes above 127 are decoded as MacRoman", async () => {
    const { kit, calls, text } = setup();
    const context = 0x13;
    await text.imports._CGContextSelectFont?.(kit.args(context, 0, f(12), 1));
    const address = kit.heap.zero(2);
    kit.cpu.write(address, Uint8Array.of(0x8a));
    await text.imports._CGContextSelectFont?.(kit.args(context, address, f(12), 1));
    text.imports._CGContextShowText?.(kit.args(context, address, 1));
    expect(calls).toContain("fill ä@0");
  });
});
