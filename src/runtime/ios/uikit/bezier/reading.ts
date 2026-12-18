import { floatBits, WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { currentPoint, pathEdges } from "../../../graphics/core-graphics/path-geometry";
import { pathContains } from "../../../graphics/core-graphics/path-hit";
import { structureMethod, UIKitClass } from "../host";
import { reversed } from "./model";
import { BEZIER_PATH, type BezierPaths } from "./state";

const NULL_RECT = [Infinity, Infinity, 0, 0] as const;
const PROPERTIES = [
  "lineWidth",
  "lineCapStyle",
  "lineJoinStyle",
  "miterLimit",
  "flatness",
  "usesEvenOddFillRule",
] as const;

/** Queries, the CGPath bridge and copying. */
export function installReading(state: BezierPaths): void {
  const { host } = state;
  const method = host.method.bind(host);
  const store = (destination: number, values: readonly number[]) =>
    values.forEach((value, index) =>
      host.write(destination + index * WORD_BYTES, floatBits(value)),
    );
  method(BEZIER_PATH, false, "isEmpty", (self) => Number(!state.get(self).segments.length));
  method(BEZIER_PATH, false, "containsPoint:", (self, args) =>
    Number(
      pathContains(
        state.get(self).segments,
        state.point(args),
        Boolean(state.values().get(self, "usesEvenOddFillRule")),
      ),
    ),
  );
  host.structure(
    BEZIER_PATH,
    false,
    "bounds",
    structureMethod((self, _args, destination) => {
      const edges = pathEdges(state.get(self).segments, true);
      if (!edges) return store(destination, NULL_RECT);
      const [left, top, right, bottom] = edges;
      store(destination, [left, top, right - left, bottom - top]);
    }),
  );
  host.structure(
    BEZIER_PATH,
    false,
    "currentPoint",
    structureMethod((self, _args, destination) =>
      store(destination, currentPoint(state.get(self).segments) ?? [0, 0]),
    ),
  );
  method(BEZIER_PATH, false, "CGPath", (self) => {
    const model = state.get(self);
    if (!model.cgPath) model.cgPath = host.coreGraphics()?.createPath(model.segments) ?? 0;
    return model.cgPath;
  });
  method(BEZIER_PATH, false, "setCGPath:", (self, args) =>
    state.edit(self, (segments) => {
      const source = host.coreGraphics()?.pathSegments(args(Argument.First));
      segments.splice(0, segments.length, ...(source ?? []));
    }),
  );
  method(BEZIER_PATH, false, "bezierPathByReversingPath", (self) =>
    state.make(host.read(self), reversed(state.get(self).segments)),
  );
  for (const name of ["copy", "copyWithZone:"])
    method(BEZIER_PATH, false, name, (self) => {
      const source = state.get(self);
      const klass = host.hostClass(BEZIER_PATH, UIKitClass.Object);
      const copy = host.retain(state.make(klass, source.segments));
      const model = state.get(copy);
      model.dash = [...source.dash];
      model.phase = source.phase;
      for (const key of PROPERTIES) state.values().set(copy, key, state.values().get(self, key));
      return copy;
    });
}
