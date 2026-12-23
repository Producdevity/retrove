import { floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import { systemFace, type Face } from "../core-text/faces";
import type { InstalledFont, InstalledFonts } from "../fonts/installed";
import { glyphShowImports } from "./glyph-show";
import { QuartzTable, type TableMemory } from "./quartz-table";
import type { TextCanvas, TextState } from "./text-draw";
import { textPositionImports, textShowImports } from "./text-show";

export { TextMode, type TextCanvas, type TextState } from "./text-draw";

export interface CGFont {
  readonly face: Face;
  /** The font file behind the face; undefined for a system face. */
  readonly installed: InstalledFont | undefined;
}
interface TextHost extends TableMemory {
  readBytes(pointer: number, length: number): Uint8Array;
  writeWord(pointer: number, value: number): void;
  readString(pointer: number): string;
  /** The text of a CFString. */
  text(pointer: number): string;
  /** The contents of a data provider. */
  providerBytes(provider: number): Uint8Array | undefined;
  readonly fonts: InstalledFonts;
  paint(context: number, draw: (canvas: TextCanvas) => void): boolean;
}
const DEFAULT_FONT_SIZE = 12;

const newState = (): TextState => ({
  font: 0,
  size: DEFAULT_FONT_SIZE,
  mode: 0,
  x: 0,
  y: 0,
  matrix: [1, 0, 0, 1],
  spacing: 0,
  selected: undefined,
});

/** CGFont and the text state and glyph drawing of a CGContext. */
export function textImports(host: TextHost) {
  const fonts = new QuartzTable<CGFont>(host),
    states = new Map<number, TextState>();
  const state = (context: number): TextState => {
    let value = states.get(context);
    if (!value) states.set(context, (value = newState()));
    return value;
  };
  const imports = {
    ...textShowImports(host, state),
    ...textPositionImports(host, state, (context) => states.get(context)),
    ...glyphShowImports(host, state, (font) => fonts.get(font)?.face),
    _CGFontCreateWithDataProvider: async (args: GuestArguments) => {
      const bytes = host.providerBytes(args(0));
      const installed = bytes && (await host.fonts.open({ bytes, path: undefined }));
      return installed ? fonts.add({ face: installed.face, installed }) : 0;
    },
    _CGFontCreateWithFontName: (args: GuestArguments) => {
      if (!args(0)) return 0;
      const name = host.text(args(0));
      return host.fonts.withFont(name, (installed) => {
        const face = installed?.face ?? systemFace(name);
        return face ? fonts.add({ face, installed }) : 0;
      });
    },
    _CGFontRetain: (args: GuestArguments) => (args(0) ? fonts.retain(args(0)) : 0),
    _CGFontRelease: (args: GuestArguments) => fonts.release(args(0)),
    _CGContextSetFont: (args: GuestArguments) => {
      const text = state(args(0));
      text.font = args(1);
      text.selected = undefined;
    },
    _CGContextSetFontSize: (args: GuestArguments) => {
      state(args(0)).size = floatFromBits(args(1));
    },
    _CGContextSetTextDrawingMode: (args: GuestArguments) => {
      state(args(0)).mode = args(1);
    },
  };
  return {
    imports,
    state,
    fonts,
    tables: [fonts],
    forget: (context: number) => states.delete(context),
  };
}
