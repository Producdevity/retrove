import type { QuartzType } from "../../ios/abi/type-ids";
import { quartzTypeId } from "../../ios/abi/type-ids";
import type { Imports } from "../core-graphics/context-calls";
import { QuartzTable } from "../core-graphics/quartz-table";
import type { HandleTable } from "../core-graphics/quartz-types";
import { fontImports } from "./font-imports";
import type { CtFont } from "./fonts";
import { frameImports, setterImports, type FrameObject } from "./frame-imports";
import type { CoreTextPlatform } from "./host";
import type { AttributedInput } from "./layout";
import { lineImports, type LineObject } from "./line-imports";

export interface CoreText {
  readonly imports: Imports;
  readonly tables: readonly HandleTable[];
  readonly types: ReadonlyArray<readonly [HandleTable, QuartzType]>;
}

/** The CoreText subset apps use for measuring and drawing styled text. */
export function coreText(platform: CoreTextPlatform): CoreText {
  const { memory, host } = platform;
  const fonts = new QuartzTable<CtFont>(memory),
    lines = new QuartzTable<LineObject>(memory),
    setters = new QuartzTable<AttributedInput>(memory),
    frames = new QuartzTable<FrameObject>(memory, (frame) => {
      if (frame.array) host.release(frame.array);
    });
  const imports: Imports = {
    ...fontImports(platform, fonts),
    ...lineImports(platform, fonts, lines),
    ...setterImports(platform, fonts, setters),
    ...frameImports(platform, setters, lines, frames),
    _CTFontGetTypeID: () => quartzTypeId("CTFont"),
    _CTLineGetTypeID: () => quartzTypeId("CTLine"),
    _CTFramesetterGetTypeID: () => quartzTypeId("CTFramesetter"),
    _CTFrameGetTypeID: () => quartzTypeId("CTFrame"),
  };
  return {
    imports,
    tables: [fonts, lines, setters, frames],
    types: [
      [fonts, "CTFont"],
      [lines, "CTLine"],
      [setters, "CTFramesetter"],
      [frames, "CTFrame"],
    ],
  };
}
