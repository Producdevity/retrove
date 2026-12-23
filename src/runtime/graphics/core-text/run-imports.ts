import { doubleBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "../core-graphics/context-calls";
import { storeFloats } from "../core-graphics/struct-store";
import type { Face } from "./faces";
import { drawLine } from "./draw";
import { storeFloat, storeRange, storeWords } from "./guest-values";
import type { CoreTextPlatform } from "./host";
import type { Measure } from "./layout";
import { atTextPosition, inkBox } from "./line-imports";
import { cutPiece, isRightToLeft, pieceStops, runMetrics, type Stop } from "./pieces";
import type { CoreTextTables, RunObject } from "./tables";

const Range = { Run: 0, Location: 1, Length: 2, Output: 3 } as const;
const Bounds = { Run: 0, Location: 1, Length: 2, Ascent: 3, Descent: 4, Leading: 5 } as const;
const Draw = { Run: 0, Context: 1, Location: 2, Length: 3 } as const;
const Image = { Destination: 0, Run: 1, Context: 2, Location: 3, Length: 4 } as const;
const RunStatus = { None: 0, RightToLeft: 1 } as const;
const LAST_UNIT = 0xffff;
const IDENTITY = [1, 0, 0, 1, 0, 0] as const;

/** The glyph a run draws a character with; system faces number theirs by character. */
function runGlyph(face: Face, character: number): number {
  if (face.bytes) return face.glyphs.glyph(character);
  return character <= LAST_UNIT ? character : 0;
}
/** The glyphs of a run from left to right. */
function glyphStops(run: RunObject, measure: Measure): Stop[] {
  const stops = pieceStops(run.piece, measure).filter((stop) => !stop.newline);
  return isRightToLeft(run.piece) ? stops.toReversed() : stops;
}
/** The glyphs in a range, where a length of 0 means up to the last one. */
function inRange(stops: readonly Stop[], location: number, length: number): readonly Stop[] {
  return stops.slice(location, length ? location + length : undefined);
}

/** Copying a run's glyphs, positions, advances and string indices to guest arrays. */
function runArrays(platform: CoreTextPlatform, { runs, measure }: CoreTextTables): Imports {
  const { memory } = platform;
  const copy =
    (write: (run: RunObject, stops: readonly Stop[], output: number) => void) =>
    (a: GuestArguments) => {
      const run = runs.get(a(Range.Run));
      if (!run || !a(Range.Output)) return;
      write(
        run,
        inRange(glyphStops(run, measure), a(Range.Location), a(Range.Length)),
        a(Range.Output),
      );
    };
  return {
    _CTRunGetGlyphs: copy(({ piece }, stops, output) => {
      const glyphs = Uint16Array.from(stops, (stop) =>
        runGlyph(piece.run.font.face, stop.character),
      );
      memory.write(output, new Uint8Array(glyphs.buffer));
    }),
    _CTRunGetPositions: copy((run, stops, output) => {
      storeFloats(
        memory,
        output,
        stops.flatMap((stop) => [run.x + stop.x, 0]),
      );
    }),
    _CTRunGetAdvances: copy((_run, stops, output) => {
      storeFloats(
        memory,
        output,
        stops.flatMap((stop) => [stop.width, 0]),
      );
    }),
    _CTRunGetStringIndices: copy((run, stops, output) =>
      storeWords(
        memory,
        output,
        stops.map((stop) => run.offset + run.piece.start + stop.index),
      ),
    ),
    // Apple lets these be null for any run; callers then copy the arrays above.
    _CTRunGetGlyphsPtr: () => 0,
    _CTRunGetPositionsPtr: () => 0,
    _CTRunGetAdvancesPtr: () => 0,
    _CTRunGetStringIndicesPtr: () => 0,
  };
}

/** CTRun, a stretch of a line with the same attributes. */
export function runImports(platform: CoreTextPlatform, tables: CoreTextTables): Imports {
  const { memory } = platform,
    { runs, measure } = tables;
  /** The part of a run a range of its glyphs covers, and where it starts in the line. */
  const part = (run: RunObject, location: number, length: number) => {
    const stops = inRange(glyphStops(run, measure), location, length);
    const from = Math.min(...stops.map((stop) => stop.index)),
      to = Math.max(...stops.map((stop) => stop.index + stop.length));
    return stops.length
      ? { piece: cutPiece(run.piece, from, to, measure), x: run.x + (stops[0]?.x ?? 0) }
      : undefined;
  };
  return {
    ...runArrays(platform, tables),
    _CTRunGetGlyphCount: (a: GuestArguments) => {
      const run = runs.get(a(Range.Run));
      return run ? glyphStops(run, measure).length : 0;
    },
    _CTRunGetAttributes: (a: GuestArguments) => runs.get(a(Range.Run))?.piece.run.attributes ?? 0,
    _CTRunGetStatus: (a: GuestArguments) => {
      const run = runs.get(a(Range.Run));
      return run && isRightToLeft(run.piece) ? RunStatus.RightToLeft : RunStatus.None;
    },
    _CTRunGetStringRange: (a: GuestArguments) => {
      const run = runs.get(a(1));
      return storeRange(
        platform,
        a(0),
        run ? run.offset + run.piece.start : 0,
        run ? run.piece.end - run.piece.start : 0,
      );
    },
    _CTRunGetTextMatrix: (a: GuestArguments) => storeFloats(memory, a(0), IDENTITY),
    _CTRunGetTypographicBounds: (a: GuestArguments) => {
      const run = runs.get(a(Bounds.Run)),
        font = run && runMetrics(run.piece.run);
      storeFloat(memory, a(Bounds.Ascent), font?.ascent ?? 0);
      storeFloat(memory, a(Bounds.Descent), font?.descent ?? 0);
      storeFloat(memory, a(Bounds.Leading), font?.leading ?? 0);
      const stops = run
        ? inRange(glyphStops(run, measure), a(Bounds.Location), a(Bounds.Length))
        : [];
      return doubleBits(stops.reduce((sum, stop) => sum + stop.width, 0));
    },
    _CTRunGetImageBounds: (a: GuestArguments) => {
      const run = runs.get(a(Image.Run)),
        shown = run && part(run, a(Image.Location), a(Image.Length));
      const ink = shown ? inkBox(platform, [shown.piece], shown.x) : ([0, 0, 0, 0] as const);
      return storeFloats(
        memory,
        a(Image.Destination),
        atTextPosition(platform, a(Image.Context), ink),
      );
    },
    _CTRunDraw: (a: GuestArguments) => {
      const run = runs.get(a(Draw.Run)),
        shown = run && part(run, a(Draw.Location), a(Draw.Length));
      if (!shown) return;
      const state = platform.textState(a(Draw.Context)),
        [xx, xy] = state.matrix;
      platform.paint(a(Draw.Context), (canvas) =>
        drawLine(canvas, [shown.piece], state, state.x + xx * shown.x, state.y + xy * shown.x),
      );
    },
  };
}
