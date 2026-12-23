import { floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "../core-graphics/context-calls";
import { storeFloats } from "../core-graphics/struct-store";
import type { CoreTextPlatform } from "./host";
import { drawLine } from "./draw";
import { storeRange } from "./guest-values";
import { layoutLines, type TextLine } from "./layout";
import type { Shared } from "./shared";
import { readInput, sliceInput } from "./source";
import type { CoreTextTables } from "./tables";

interface Range {
  readonly location: number;
  readonly length: number;
}
interface Origin {
  readonly x: number;
  readonly y: number;
}
export interface FrameObject {
  readonly lines: readonly TextLine[];
  /** Where the text of the lines starts in the original string. */
  readonly offset: number;
  readonly hold: Shared | undefined;
  /** Line origins relative to the lower left corner of the path. */
  readonly origins: readonly Origin[];
  readonly box: { readonly x: number; readonly y: number };
  readonly range: Range;
  readonly visible: Range;
  /** The CGPath and CFDictionary the frame was made with, which it keeps. */
  readonly path: number;
  readonly attributes: number;
  /** The lines as an NSArray, made on first request. */
  array: number;
}
const Arg = {
  Setter: 0,
  Location: 1,
  Length: 2,
  Path: 3,
  Attributes: 4,
  Width: 5,
  Height: 6,
  Fit: 7,
  Frame: 0,
  Context: 1,
  Origins: 3,
  Stret: 1,
  SuggestLocation: 2,
  SuggestLength: 3,
} as const;

/** The lines that fit into `height`, with their origins measured up from its bottom. */
function fitLines(lines: readonly TextLine[], height: number) {
  const fitted: TextLine[] = [],
    origins: Origin[] = [];
  let top = height;
  for (const line of lines) {
    const y = top - (fitted.length ? line.gap : 0) - line.above;
    if (y - line.below < 0) break;
    fitted.push(line);
    origins.push({ x: line.x, y });
    top = y - line.below;
  }
  return { fitted, origins, used: height - top };
}
function rangeEnd(lines: readonly TextLine[], offset: number): number {
  const last = lines.at(-1);
  return last ? offset + last.start + last.length : offset;
}

/** CTFramesetter measuring. */
export function setterImports(platform: CoreTextPlatform, tables: CoreTextTables): Imports {
  const { setters, measure } = tables;
  return {
    _CTFramesetterCreateWithAttributedString: async (a: GuestArguments) => {
      const input = a(0) ? await readInput(platform, tables, a(0)) : undefined;
      return input ? setters.add(input) : 0;
    },
    _CTFramesetterSuggestFrameSizeWithConstraints: (a: GuestArguments) => {
      const input = setters.get(a(Arg.Stret));
      const sub = sliceInput(
        input ?? { text: "", runs: [] },
        a(Arg.SuggestLocation),
        a(Arg.SuggestLength),
      );
      const width = floatFromBits(a(Arg.Width)),
        height = floatFromBits(a(Arg.Height));
      const { fitted, used } = fitLines(layoutLines(sub, width, measure), height);
      const size = [
        Math.max(0, ...fitted.map((line) => line.x + line.width - line.trailing)),
        used,
      ];
      if (a(Arg.Fit)) storeRange(platform, a(Arg.Fit), a(Arg.SuggestLocation), rangeEnd(fitted, 0));
      return storeFloats(platform.memory, a(0), size);
    },
  };
}

/** CTFrame creation, queries and drawing. */
export function frameImports(
  platform: CoreTextPlatform,
  { setters, lines, frames, measure, addLine }: CoreTextTables,
): Imports {
  const { memory, host } = platform;
  return {
    _CTFramesetterCreateFrame: (a: GuestArguments) => {
      const input = setters.get(a(Arg.Setter));
      const box = platform.pathBox(a(Arg.Path));
      if (!input || !box) return 0;
      const [left, bottom, right, top] = box;
      const sub = sliceInput(input, a(Arg.Location), a(Arg.Length));
      const { fitted, origins } = fitLines(layoutLines(sub, right - left, measure), top - bottom);
      const offset = Math.min(a(Arg.Location), input.text.length);
      return frames.add({
        lines: fitted,
        offset,
        hold: input.hold?.retain(),
        origins,
        box: { x: left, y: bottom },
        range: { location: offset, length: sub.text.length },
        visible: { location: offset, length: rangeEnd(fitted, 0) },
        path: host.retain(a(Arg.Path)),
        attributes: a(Arg.Attributes) ? host.retain(a(Arg.Attributes)) : 0,
        array: 0,
      });
    },
    _CTFrameGetLines: (a: GuestArguments) => {
      const frame = frames.get(a(Arg.Frame));
      if (!frame) return 0;
      if (!frame.array) {
        const handles = frame.lines.map((line) => addLine(line, frame.offset, frame.hold));
        frame.array = host.array(handles);
        for (const handle of handles) void lines.release(handle);
      }
      return frame.array;
    },
    _CTFrameGetStringRange: (a: GuestArguments) => {
      const frame = frames.get(a(Arg.Stret));
      return storeRange(platform, a(0), frame?.range.location ?? 0, frame?.range.length ?? 0);
    },
    _CTFrameGetVisibleStringRange: (a: GuestArguments) => {
      const frame = frames.get(a(Arg.Stret));
      return storeRange(platform, a(0), frame?.visible.location ?? 0, frame?.visible.length ?? 0);
    },
    _CTFrameGetLineOrigins: (a: GuestArguments) => {
      const frame = frames.get(a(Arg.Frame));
      if (!frame || !a(Arg.Origins)) return;
      const first = a(Arg.Location),
        count = a(Arg.Length) > 0 ? a(Arg.Length) : frame.origins.length;
      const values = frame.origins.slice(first, first + count).flatMap(({ x, y }) => [x, y]);
      storeFloats(memory, a(Arg.Origins), values);
    },
    _CTFrameDraw: (a: GuestArguments) => {
      const frame = frames.get(a(Arg.Frame));
      if (!frame) return;
      const state = platform.textState(a(Arg.Context));
      platform.paint(a(Arg.Context), (canvas) =>
        frame.lines.forEach((line, index) => {
          const origin = frame.origins[index];
          if (origin)
            drawLine(canvas, line.pieces, state, frame.box.x + origin.x, frame.box.y + origin.y);
        }),
      );
    },
  };
}
