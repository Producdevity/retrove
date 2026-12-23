import { rectangle } from "../../../graphics/core-graphics/path-shapes";
import { rememberPath } from "../../../graphics/core-graphics/remembered-paths";
import { floatFromBits } from "../../abi/scalars";
import { BLENDS } from "../../../graphics/core-graphics/context-drawing";
import type { CoreGraphics } from "../../../graphics/core-graphics/coregraphics";
import type { RasterContext } from "../../../graphics/core-graphics/bitmap-context";
import type { GuestArguments } from "../../objc/host";

const RECT_WORDS = 4;
const FRAME_WIDTH = 1;

interface RectHost {
  coreGraphics(): CoreGraphics | undefined;
}
type Rect = readonly [number, number, number, number];

const rectAt = (a: GuestArguments): Rect => {
  const [x = 0, y = 0, width = 0, height = 0] = Array.from({ length: RECT_WORDS }, (_, index) =>
    floatFromBits(a(index)),
  );
  return [x, y, width, height];
};

const BORDER_SIDES = 2;

/** The four sides of a one-point border drawn inside the rectangle. */
function frame(canvas: RasterContext, [x, y, width, height]: Rect): void {
  const side = Math.min(FRAME_WIDTH, Math.abs(width), Math.abs(height)),
    inner = height - side * BORDER_SIDES;
  canvas.fillRect(x, y, width, side);
  canvas.fillRect(x, y + height - side, width, side);
  canvas.fillRect(x, y + side, side, inner);
  canvas.fillRect(x + width - side, y + side, side, inner);
}

/** UIRectFill, UIRectFrame and UIRectClip, with and without a blend mode. */
export function rectDrawingFunctions(
  host: RectHost,
): Record<string, (args: GuestArguments) => unknown> {
  const draw = (mode: number | undefined, paint: (canvas: RasterContext) => void) => {
    host.coreGraphics()?.drawCurrent((canvas) => {
      canvas.save();
      try {
        if (mode !== undefined) canvas.globalCompositeOperation = BLENDS[mode] ?? "source-over";
        paint(canvas);
      } finally {
        canvas.restore();
      }
    });
  };
  const fill = (a: GuestArguments, mode?: number) => {
    const [x, y, width, height] = rectAt(a);
    draw(mode, (canvas) => canvas.fillRect(x, y, width, height));
  };
  const border = (a: GuestArguments, mode?: number) => {
    const rect = rectAt(a);
    draw(mode, (canvas) => frame(canvas, rect));
  };
  return {
    _UIRectFill: (a) => fill(a),
    _UIRectFillUsingBlendMode: (a) => fill(a, a(RECT_WORDS)),
    _UIRectFrame: (a) => border(a),
    _UIRectFrameUsingBlendMode: (a) => border(a, a(RECT_WORDS)),
    _UIRectClip: (a) => {
      const [x, y, width, height] = rectAt(a);
      host.coreGraphics()?.drawCurrent((canvas) => {
        const path = new Path2D();
        path.rect(x, y, width, height);
        canvas.clip(rememberPath(path, rectangle([x, y, width, height])));
      });
    },
  };
}
