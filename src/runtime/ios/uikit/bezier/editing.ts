import { Argument } from "../../objc/host";
import { arc, hasCurrentPoint, transformed } from "./model";
import { BEZIER_PATH, type BezierPaths } from "./state";

const Floats = { Curve: 6, Quad: 4, Arc: 5, Transform: 6 } as const;
const BOOL_MASK = 0xff;

/** Building and transforming a UIBezierPath. */
export function installEditing(state: BezierPaths): void {
  const method = state.host.method.bind(state.host);
  method(BEZIER_PATH, false, "moveToPoint:", (self, args) =>
    state.edit(self, (segments) => void segments.push({ op: "move", to: state.point(args) })),
  );
  method(BEZIER_PATH, false, "addLineToPoint:", (self, args) =>
    state.edit(self, (segments) => {
      if (hasCurrentPoint(segments)) segments.push({ op: "line", to: state.point(args) });
    }),
  );
  method(BEZIER_PATH, false, "addCurveToPoint:controlPoint1:controlPoint2:", (self, args) =>
    state.edit(self, (segments) => {
      if (!hasCurrentPoint(segments)) return;
      const [x = 0, y = 0, x1 = 0, y1 = 0, x2 = 0, y2 = 0] = state.floats(args, Floats.Curve);
      segments.push({ op: "curve", first: [x1, y1], second: [x2, y2], to: [x, y] });
    }),
  );
  method(BEZIER_PATH, false, "addQuadCurveToPoint:controlPoint:", (self, args) =>
    state.edit(self, (segments) => {
      if (!hasCurrentPoint(segments)) return;
      const [x = 0, y = 0, cx = 0, cy = 0] = state.floats(args, Floats.Quad);
      segments.push({ op: "quad", control: [cx, cy], to: [x, y] });
    }),
  );
  method(
    BEZIER_PATH,
    false,
    "addArcWithCenter:radius:startAngle:endAngle:clockwise:",
    (self, args) =>
      state.edit(self, (segments) => {
        const [x = 0, y = 0, radius = 0, start = 0, end = 0] = state.floats(args, Floats.Arc);
        const clockwise = Boolean(args(Floats.Arc) & BOOL_MASK);
        segments.push(...arc(segments, [x, y], radius, start, end, clockwise));
      }),
  );
  method(BEZIER_PATH, false, "closePath", (self) =>
    state.edit(self, (segments) => {
      if (hasCurrentPoint(segments)) segments.push({ op: "close" });
    }),
  );
  method(BEZIER_PATH, false, "removeAllPoints", (self) =>
    state.edit(self, (segments) => void segments.splice(0)),
  );
  method(BEZIER_PATH, false, "appendPath:", (self, args) =>
    state.edit(self, (segments) => segments.push(...state.get(args(Argument.First)).segments)),
  );
  method(BEZIER_PATH, false, "applyTransform:", (self, args) =>
    state.edit(self, (segments) => {
      segments.splice(
        0,
        segments.length,
        ...transformed(segments, state.floats(args, Floats.Transform)),
      );
    }),
  );
}
