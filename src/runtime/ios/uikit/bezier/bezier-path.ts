import { floatBits } from "../../abi/scalars";
import { installInstanceValues } from "../../objc/instance-values";
import { UIKitClass } from "../host";
import { installBezierDrawing } from "./drawing";
import { installEditing } from "./editing";
import { installFactories } from "./factories";
import { installReading } from "./reading";
import { BEZIER_PATH, BezierPaths, type BezierHost } from "./state";

const DEFAULT_LINE_WIDTH = 1;
const DEFAULT_MITER_LIMIT = 10;
const DEFAULT_FLATNESS = 0.6;

/** UIBezierPath: its own segments, replayed into the current context to draw. */
export function installBezierPaths(host: BezierHost): void {
  host.hostClass(BEZIER_PATH, UIKitClass.Object);
  const state: BezierPaths = new BezierPaths(host, () => values);
  const values = installInstanceValues(
    host,
    BEZIER_PATH,
    {
      words: {
        lineWidth: floatBits(DEFAULT_LINE_WIDTH),
        lineCapStyle: 0,
        lineJoinStyle: 0,
        miterLimit: floatBits(DEFAULT_MITER_LIMIT),
        flatness: floatBits(DEFAULT_FLATNESS),
        usesEvenOddFillRule: 0,
      },
    },
    async (self) => {
      await state.dropPath(self);
      state.forget(self);
      host.destroy(self);
    },
  );
  host.method(BEZIER_PATH, false, "init", (self) => self);
  installFactories(state);
  installEditing(state);
  installReading(state);
  installBezierDrawing(state);
}
