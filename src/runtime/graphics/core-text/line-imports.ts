import { doubleBits, floatBits, WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "../core-graphics/context-calls";
import type { QuartzTable } from "../core-graphics/quartz-table";
import type { CtFont } from "./fonts";
import type { CoreTextPlatform } from "./host";
import { drawLine, type DrawableLine } from "./draw";
import { layoutSingleLine, type AttributedInput } from "./layout";
import { readInput } from "./source";

/** A laid out line with the offset of its text inside the original string. */
export interface LineObject extends DrawableLine {
  readonly offset: number;
}
const RANGE_BYTES = WORD_BYTES + WORD_BYTES;
const Arg = { Line: 0, Ascent: 1, Descent: 2, Leading: 3, Context: 1, Stret: 1 } as const;

/** Writes a CFRange where a struct result is returned through the pointer in r0. */
export function storeRange(
  platform: Pick<CoreTextPlatform, "memory">,
  destination: number,
  location: number,
  length: number,
): number {
  const view = new DataView(new ArrayBuffer(RANGE_BYTES));
  view.setInt32(0, location, true);
  view.setInt32(WORD_BYTES, length, true);
  platform.memory.write(destination, new Uint8Array(view.buffer));
  return destination;
}

/** CTLine over an attributed string. */
export function lineImports(
  platform: CoreTextPlatform,
  fonts: QuartzTable<CtFont>,
  lines: QuartzTable<LineObject>,
): Imports {
  const writeFloat = (pointer: number, value: number) => {
    if (!pointer) return;
    const view = new DataView(new ArrayBuffer(WORD_BYTES));
    view.setUint32(0, floatBits(value), true);
    platform.memory.write(pointer, new Uint8Array(view.buffer));
  };
  return {
    _CTLineCreateWithAttributedString: async (a: GuestArguments) => {
      const input: AttributedInput | undefined = a(0)
        ? await readInput(platform, fonts, a(0))
        : undefined;
      if (!input) return 0;
      return lines.add({
        line: layoutSingleLine(input, platform.measure),
        text: input.text,
        offset: 0,
      });
    },
    _CTLineGetTypographicBounds: (a: GuestArguments) => {
      const item = lines.get(a(Arg.Line));
      writeFloat(a(Arg.Ascent), item?.line.ascent ?? 0);
      writeFloat(a(Arg.Descent), item?.line.descent ?? 0);
      writeFloat(a(Arg.Leading), item?.line.leading ?? 0);
      return doubleBits(item?.line.width ?? 0);
    },
    _CTLineGetTrailingWhitespaceWidth: (a: GuestArguments) =>
      doubleBits(lines.get(a(Arg.Line))?.line.trailing ?? 0),
    _CTLineGetStringRange: (a: GuestArguments) => {
      const item = lines.get(a(Arg.Stret));
      return storeRange(
        platform,
        a(0),
        item ? item.offset + item.line.start : 0,
        item?.line.length ?? 0,
      );
    },
    _CTLineDraw: (a: GuestArguments) => {
      const item = lines.get(a(Arg.Line));
      if (!item) return;
      const state = platform.textState(a(Arg.Context));
      platform.paint(a(Arg.Context), (canvas) => drawLine(canvas, item, state, state.x, state.y));
      state.x += item.line.width;
    },
  };
}
