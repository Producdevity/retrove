import { floatBits, floatFromBits, WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import { createFont, cssFont } from "../core-text/fonts";
import type { InstalledFonts } from "../fonts/installed";
import { drawText, type TextCanvas, type TextState } from "./text-draw";

export interface TextShowHost {
  readString(pointer: number): string;
  readBytes(pointer: number, length: number): Uint8Array;
  readonly fonts: InstalledFonts;
  paint(context: number, draw: (canvas: TextCanvas) => void): boolean;
}
const Select = { Context: 0, Name: 1, Size: 2 } as const;
const Position = { Context: 0, X: 1, Y: 2 } as const;
const Show = { Context: 0, Text: 1, Length: 2 } as const;
const ShowAt = { Context: 0, X: 1, Y: 2, Text: 3, Length: 4 } as const;
const decoder = new TextDecoder("macintosh");

/** CGContextSelectFont, CGContextShowText and the other showing of 8-bit text with a named font. */
export function textShowImports(host: TextShowHost, state: (context: number) => TextState) {
  const show = (context: number, pointer: number, length: number) => {
    const text = state(context);
    const count = Math.max(0, length | 0);
    if (!text.selected || !count || !pointer) return;
    const value = decoder.decode(host.readBytes(pointer, count));
    drawText(
      (target, draw) => host.paint(target, draw),
      context,
      text,
      value,
      cssFont({ ...text.selected, size: text.size }),
    );
  };
  return {
    _CGContextSelectFont: (a: GuestArguments) => {
      const text = state(a(Select.Context));
      const size = floatFromBits(a(Select.Size));
      if (!a(Select.Name)) return;
      const name = host.readString(a(Select.Name));
      return host.fonts.withFont(name, (installed) => {
        const font = createFont(name, size, installed?.face);
        if (!font) return;
        text.selected = font;
        text.size = size;
        text.font = 0;
      });
    },
    _CGContextSetCharacterSpacing: (a: GuestArguments) => {
      state(a(0)).spacing = floatFromBits(a(1));
    },
    _CGContextShowText: (a: GuestArguments) => show(a(Show.Context), a(Show.Text), a(Show.Length)),
    _CGContextShowTextAtPoint: (a: GuestArguments) => {
      const text = state(a(ShowAt.Context));
      text.x = floatFromBits(a(ShowAt.X));
      text.y = floatFromBits(a(ShowAt.Y));
      show(a(ShowAt.Context), a(ShowAt.Text), a(ShowAt.Length));
    },
  };
}

const TEXT_MATRIX_FLOATS = 6;

/** The text position and matrix calls. */
export function textPositionImports(
  host: { writeWord(pointer: number, value: number): void },
  state: (context: number) => TextState,
  peek: (context: number) => TextState | undefined,
) {
  return {
    _CGContextSetTextPosition: (args: GuestArguments) => {
      const text = state(args(Position.Context));
      text.x = floatFromBits(args(Position.X));
      text.y = floatFromBits(args(Position.Y));
    },
    _CGContextGetTextPosition: (args: GuestArguments) => {
      const text = peek(args(1));
      host.writeWord(args(0), floatBits(text?.x ?? 0));
      host.writeWord(args(0) + WORD_BYTES, floatBits(text?.y ?? 0));
    },
    _CGContextGetTextMatrix: (args: GuestArguments) => {
      const text = state(args(1));
      const values = [...text.matrix, text.x, text.y];
      values.forEach((value, index) =>
        host.writeWord(args(0) + index * WORD_BYTES, floatBits(value)),
      );
      return args(0);
    },
    _CGContextSetTextMatrix: (args: GuestArguments) => {
      const text = state(args(0));
      const [a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0] = Array.from(
        { length: TEXT_MATRIX_FLOATS },
        (_, index) => floatFromBits(args(1 + index)),
      );
      text.matrix = [a, b, c, d];
      text.x = tx;
      text.y = ty;
    },
  };
}
