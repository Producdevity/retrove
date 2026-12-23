import { floatFromBits, WORD_BYTES, floatBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { BLENDS, CAPS, JOINS } from "../../../graphics/core-graphics/context-drawing";
import type { RasterContext } from "../../../graphics/core-graphics/bitmap-context";
import { rememberPath } from "../../../graphics/core-graphics/remembered-paths";
import { replay } from "../../../graphics/core-graphics/paths";
import { BEZIER_PATH, type BezierPaths } from "./state";

const Dash = { Pattern: 0, Count: 1, Phase: 2 } as const;

/** Fill, stroke and clip, replayed into the current drawing context. */
export function installBezierDrawing(state: BezierPaths): void {
  const { host } = state;
  const method = host.method.bind(host);
  const number = (self: number, name: string) => floatFromBits(state.values().get(self, name));
  const paint = (
    self: number,
    mode: number | undefined,
    alpha: number,
    action: (canvas: RasterContext, path: Path2D) => void,
  ) => {
    const { segments } = state.get(self);
    if (!segments.length) return;
    const path = new Path2D();
    replay(rememberPath(path, segments), segments);
    host.coreGraphics()?.drawCurrent((canvas) => {
      canvas.save();
      try {
        canvas.globalAlpha *= Math.min(1, Math.max(0, alpha));
        if (mode !== undefined) canvas.globalCompositeOperation = BLENDS[mode] ?? "source-over";
        action(canvas, path);
      } finally {
        canvas.restore();
      }
    });
  };
  const fill = (canvas: RasterContext, path: Path2D, self: number) =>
    canvas.fill(path, state.values().get(self, "usesEvenOddFillRule") ? "evenodd" : "nonzero");
  const stroke = (canvas: RasterContext, path: Path2D, self: number) => {
    const model = state.get(self);
    canvas.lineWidth = number(self, "lineWidth");
    canvas.lineCap = CAPS[state.values().get(self, "lineCapStyle")] ?? "butt";
    canvas.lineJoin = JOINS[state.values().get(self, "lineJoinStyle")] ?? "miter";
    canvas.miterLimit = number(self, "miterLimit");
    canvas.setLineDash(model.dash);
    canvas.lineDashOffset = model.phase;
    canvas.stroke(path);
  };
  method(BEZIER_PATH, false, "fill", (self) =>
    paint(self, undefined, 1, (c, p) => fill(c, p, self)),
  );
  method(BEZIER_PATH, false, "stroke", (self) =>
    paint(self, undefined, 1, (c, p) => stroke(c, p, self)),
  );
  method(BEZIER_PATH, false, "fillWithBlendMode:alpha:", (self, args) =>
    paint(self, args(Argument.First), floatFromBits(args(Argument.Second)), (c, p) =>
      fill(c, p, self),
    ),
  );
  method(BEZIER_PATH, false, "strokeWithBlendMode:alpha:", (self, args) =>
    paint(self, args(Argument.First), floatFromBits(args(Argument.Second)), (c, p) =>
      stroke(c, p, self),
    ),
  );
  method(BEZIER_PATH, false, "addClip", (self) =>
    paint(self, undefined, 1, (c, p) =>
      c.clip(p, state.values().get(self, "usesEvenOddFillRule") ? "evenodd" : "nonzero"),
    ),
  );
  installDashes(state);
}

function installDashes(state: BezierPaths): void {
  const { host } = state;
  host.method(BEZIER_PATH, false, "setLineDash:count:phase:", (self, args) => {
    const model = state.get(self),
      count = Math.max(0, args(Dash.Count) | 0),
      pattern = args(Dash.Pattern);
    model.dash = pattern
      ? Array.from({ length: count }, (_, index) =>
          floatFromBits(host.read(pattern + index * WORD_BYTES)),
        )
      : [];
    model.phase = floatFromBits(args(Dash.Phase));
  });
  host.method(BEZIER_PATH, false, "getLineDash:count:phase:", (self, args) => {
    const model = state.get(self);
    if (args(Dash.Pattern))
      model.dash.forEach((value, index) =>
        host.write(args(Dash.Pattern) + index * WORD_BYTES, floatBits(value)),
      );
    if (args(Dash.Count)) host.write(args(Dash.Count), model.dash.length);
    if (args(Dash.Phase)) host.write(args(Dash.Phase), floatBits(model.phase));
  });
}
