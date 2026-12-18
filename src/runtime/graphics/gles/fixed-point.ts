import { signed, words2, words4 } from "./arguments";
import type { GlesContext } from "./context";

const FIXED_ONE = 0x10000;
const unit = (value: number): number => Math.max(0, Math.min(1, signed(value) / FIXED_ONE));
const fixed = (value: number): number => signed(value) / FIXED_ONE;

/** The GLfixed forms of the ES 1.1 calls that also take floats. */
export function installFixedPoint(host: GlesContext): void {
  host.bind("ClearColorx", (a) => {
    const [red, green, blue, alpha] = words4(a);
    host.gl().clearColor(unit(red), unit(green), unit(blue), unit(alpha));
  });
  host.bind("ClearDepthx", (a) => host.gl().clearDepth(unit(a(0))));
  host.bind("DepthRangex", (a) => {
    const [near, far] = words2(a);
    host.gl().depthRange(unit(near), unit(far));
  });
  host.bind("LineWidthx", (a) => host.gl().lineWidth(fixed(a(0))));
  host.bind("PolygonOffsetx", (a) => {
    const [factor, units] = words2(a);
    host.gl().polygonOffset(fixed(factor), fixed(units));
  });
  host.bind("SampleCoveragex", (a) => {
    const [value, invert] = words2(a);
    host.gl().sampleCoverage(unit(value), Boolean(invert));
  });
}
