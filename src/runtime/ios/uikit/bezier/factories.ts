import { Argument } from "../../objc/host";
import type { Segment } from "../../../graphics/core-graphics/paths";
import { arc, cornerRectangle, ellipse, rectangle, roundedRectangle } from "./model";
import { BEZIER_PATH, type BezierPaths } from "./state";

const RECT_FLOATS = 4;
const SIZE_FLOATS = 2;
const ONE_FLOAT = 1;
const Words = { Corners: RECT_FLOATS, Radii: RECT_FLOATS + 1, Clockwise: 5 } as const;
const BOOL_MASK = 0xff;
type Arguments = (index: number) => number;

/** UIBezierPath class factories. */
export function installFactories(state: BezierPaths): void {
  const method = state.host.method.bind(state.host);
  const rect = (args: Arguments) => state.floats(args, RECT_FLOATS);
  const factory = (selector: string, segments: (args: Arguments) => Segment[]) =>
    method(BEZIER_PATH, true, selector, (cls, args) => state.make(cls, segments(args)));
  method(BEZIER_PATH, true, "bezierPath", (cls) => state.make(cls, []));
  factory("bezierPathWithRect:", (args) => rectangle(rect(args)));
  factory("bezierPathWithOvalInRect:", (args) => ellipse(rect(args)));
  factory("bezierPathWithRoundedRect:cornerRadius:", (args) => {
    const [radius = 0] = state.floats(args, ONE_FLOAT, Words.Corners);
    return roundedRectangle([...rect(args), radius, radius]);
  });
  factory("bezierPathWithRoundedRect:byRoundingCorners:cornerRadii:", (args) => {
    const [x = 0, y = 0, width = 0, height = 0] = rect(args);
    const [rx = 0, ry = 0] = state.floats(args, SIZE_FLOATS, Words.Radii);
    return cornerRectangle([x, y, width, height], args(Words.Corners), [rx, ry]);
  });
  factory("bezierPathWithArcCenter:radius:startAngle:endAngle:clockwise:", (args) => {
    const [x = 0, y = 0, radius = 0, start = 0, end = 0] = state.floats(args, Words.Clockwise);
    return arc([], [x, y], radius, start, end, Boolean(args(Words.Clockwise) & BOOL_MASK));
  });
  method(BEZIER_PATH, true, "bezierPathWithCGPath:", (cls, args) =>
    state.make(cls, state.host.coreGraphics()?.pathSegments(args(Argument.First)) ?? []),
  );
}
