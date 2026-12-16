import { floatBits, floatFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import type { UiContext } from "./context";
import type { ViewData } from "./view-data";

const VIEW_CLASS = "UIView";
const HIT_TEST = "hitTest:withEvent:";
const POINT_INSIDE = "pointInside:withEvent:";
const ALPHA_CUTOFF = 0.01;
/** Finds the view under a point in `view`'s coordinates, or 0. */
export type HitTest = (view: number, x: number, y: number) => Promise<number>;

function contains({ bounds: [left, top, width, height] }: ViewData, x: number, y: number): boolean {
  return x >= left && y >= top && x < left + width && y < top + height;
}

/** UIKit's hit test, which an app's views take part in by overriding either method. */
export function installHitTesting(ctx: UiContext): HitTest {
  const { method, lookup, read, send, kit, geo } = ctx;
  const { data } = kit;
  const overridden = (view: number, selector: string) =>
    typeof lookup(read(view), selector) === "number";
  const inside = async (view: number, x: number, y: number, event: number): Promise<boolean> =>
    overridden(view, POINT_INSIDE)
      ? !!(await send(view, POINT_INSIDE, [floatBits(x), floatBits(y), event]))
      : contains(data(view), x, y);
  const search = async (self: number, x: number, y: number, event: number): Promise<number> => {
    const view = data(self);
    if (view.hidden || !view.interactive || view.alpha <= ALPHA_CUTOFF) return 0;
    if (!(await inside(self, x, y, event))) return 0;
    for (const child of view.children.toReversed()) {
      const found = await hit(child, ...geo.fromParent(data(child), [x, y]), event);
      if (found) return found;
    }
    return self;
  };
  const hit = async (view: number, x: number, y: number, event: number): Promise<number> =>
    overridden(view, HIT_TEST)
      ? Number(await send(view, HIT_TEST, [floatBits(x), floatBits(y), event]))
      : search(view, x, y, event);
  method(VIEW_CLASS, false, HIT_TEST, (self, args) =>
    search(
      self,
      floatFromBits(args(Argument.First)),
      floatFromBits(args(Argument.Second)),
      args(Argument.Third),
    ),
  );
  method(VIEW_CLASS, false, POINT_INSIDE, (self, args) =>
    Number(
      contains(
        data(self),
        floatFromBits(args(Argument.First)),
        floatFromBits(args(Argument.Second)),
      ),
    ),
  );
  return (view, x, y) => hit(view, x, y, 0);
}
