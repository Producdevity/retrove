import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import type { GuestArguments, HostResult } from "../../objc/host";
import { structureMethod } from "../host";
import type { UiContext } from "../touch/context";
import type { PointLike, Rect } from "../touch/view-data";

const VIEW = "UIView";
const FRAME = "accessibilityFrame";
const POINT = "accessibilityActivationPoint";
const HALF = 0.5;
const PAIR = 2;
const QUAD = 4;
type ToWindow = (point: PointLike, view: number) => PointLike;

/** The smallest upright rectangle around `rect` of `view` in screen coordinates. */
function screenRect(toWindow: ToWindow, [x, y, width, height]: Rect, view: number): Rect {
  const corners = [
    toWindow([x, y], view),
    toWindow([x + width, y], view),
    toWindow([x, y + height], view),
    toWindow([x + width, y + height], view),
  ];
  const across = corners.map((point) => point[0]),
    down = corners.map((point) => point[1]);
  const left = Math.min(...across),
    top = Math.min(...down);
  return [left, top, Math.max(...across) - left, Math.max(...down) - top];
}
const floats = (args: GuestArguments, count: number): number[] =>
  Array.from({ length: count }, (_, index) => floatFromBits(args(index)));

/** A view's frame and activation point for assistive apps, which follow it until the app sets one. */
export function installAccessibilityGeometry(ctx: UiContext): void {
  const { method, stored, kit } = ctx;
  const toWindow: ToWindow = (point, view) => ctx.geo.convertPoint(point, view, 0);
  const frame = (self: number) =>
    stored.floats(self, FRAME, screenRect(toWindow, kit.data(self).bounds, self));
  const point = (self: number) => {
    const [x = 0, y = 0, width = 0, height = 0] = frame(self);
    return stored.floats(self, POINT, [x + width * HALF, y + height * HALF]);
  };
  for (const [name, setter, count, value] of [
    [FRAME, "setAccessibilityFrame:", QUAD, frame],
    [POINT, "setAccessibilityActivationPoint:", PAIR, point],
  ] as const) {
    method(
      VIEW,
      false,
      name,
      structureMethod((self, _args, out) => {
        value(self).forEach((part, index) => ctx.write(out + index * WORD_BYTES, floatBits(part)));
      }),
    );
    method(VIEW, false, setter, (self, args) => stored.set(self, name, floats(args, count)));
  }
}

interface ConversionHost {
  readonly toWindow: ToWindow;
  readonly write: (address: number, value: number) => void;
  readonly send: (target: number, selector: string, args?: number[]) => Promise<HostResult>;
  readonly autorelease: (pointer: number) => number;
  /** Tells a completion handler that no Guided Access session was started. */
  readonly refuse: (block: number) => Promise<void>;
}
/** Where the rectangle and the view are among the arguments, after the result's address. */
const RECT_ARGUMENT = 1;
const VIEW_ARGUMENT = 5;

/** UIAccessibilityConvert… functions, and a Guided Access request only a supervised device grants. */
export function accessibilityConversions(host: ConversionHost) {
  return {
    _UIAccessibilityConvertFrameToScreenCoordinates: (a: GuestArguments) => {
      const at = (index: number) => floatFromBits(a(RECT_ARGUMENT + index));
      const rect: Rect = [at(0), at(1), at(PAIR), at(PAIR + 1)];
      screenRect(host.toWindow, rect, a(VIEW_ARGUMENT)).forEach((value, index) =>
        host.write(a(0) + index * WORD_BYTES, floatBits(value)),
      );
    },
    _UIAccessibilityConvertPathToScreenCoordinates: async (a: GuestArguments) => {
      if (!a(0)) return 0;
      const [left, top] = host.toWindow([0, 0], a(1)),
        [acrossX, acrossY] = host.toWindow([1, 0], a(1)),
        [downX, downY] = host.toWindow([0, 1], a(1));
      const copy = await host.send(a(0), "copy");
      if (typeof copy !== "number") return 0;
      const matrix = [acrossX - left, acrossY - top, downX - left, downY - top, left, top];
      await host.send(copy, "applyTransform:", matrix.map(floatBits));
      return host.autorelease(copy);
    },
    _UIAccessibilityRequestGuidedAccessSession: (a: GuestArguments) => host.refuse(a(1)),
  };
}
