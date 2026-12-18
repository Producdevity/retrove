import { cmykToRgba } from "./cmyk";
import type { Imports } from "./context-calls";
import { componentColor } from "./context-drawing";
import type { QuartzObjects } from "./quartz-objects";
import { floatWords } from "./quartz-objects";

const CMYK_FLOATS = 5;
const Argument = { Context: 0, Components: 1 } as const;

const cmykColor = (components: readonly number[]): string => componentColor(cmykToRgba(components));

/** Setters for rendering hints a canvas has no counterpart for, and the CMYK color setters. */
export function contextSettingImports(objects: QuartzObjects): Imports {
  const ignored = () => undefined;
  const color =
    (stroke: boolean): Imports[string] =>
    (a) => {
      const canvas = objects.canvas(a(Argument.Context));
      if (!canvas) return;
      const value = cmykColor(floatWords(a, Argument.Components, CMYK_FLOATS));
      if (stroke) canvas.strokeStyle = value;
      else canvas.fillStyle = value;
    };
  return {
    _CGContextSetCMYKFillColor: color(false),
    _CGContextSetCMYKStrokeColor: color(true),
    _CGContextFlush: ignored,
    _CGContextSynchronize: ignored,
    _CGContextSetFlatness: ignored,
    _CGContextSetRenderingIntent: ignored,
    _CGContextSetAllowsFontSmoothing: ignored,
    _CGContextSetAllowsFontSubpixelPositioning: ignored,
    _CGContextSetAllowsFontSubpixelQuantization: ignored,
    _CGContextSetShouldSubpixelPositionFonts: ignored,
    _CGContextSetShouldSubpixelQuantizeFonts: ignored,
  };
}
