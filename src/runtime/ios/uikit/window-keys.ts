import { floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { callImplementation } from "../objc/registrars";
import { postNotification } from "./notifications";
import { structureMethod } from "./host";
import { classPointer, type UiContext } from "./touch/context";
import { attachRootView } from "./touch/controllers";
import { writePoint } from "./touch/geometry";
import type { PointLike } from "./touch/view-data";

const WINDOW = "UIWindow";
const VIEW = "UIView";
const BOOL_MASK = 0xff;
const POINT_WORDS = [Argument.First, Argument.Second];
const RECTANGLE_WORDS = [...POINT_WORDS, Argument.Third, Argument.Fourth];
export const WindowNotification = {
  BecomeKey: "UIWindowDidBecomeKeyNotification",
  ResignKey: "UIWindowDidResignKeyNotification",
  BecomeVisible: "UIWindowDidBecomeVisibleNotification",
  BecomeHidden: "UIWindowDidBecomeHiddenNotification",
} as const;

/** Key and visible window state, the notifications that announce it, and window conversions. */
export function installWindowKeys(ctx: UiContext): void {
  const { method, state, kit, send, stored, lookup, names } = ctx;
  const visible = new Set<number>();
  const announce = (name: string, window: number) => postNotification(ctx, name, window);
  const show = async (window: number): Promise<void> => {
    await attachRootView(ctx, window);
    if (visible.has(window)) return;
    visible.add(window);
    await announce(WindowNotification.BecomeVisible, window);
  };
  for (const [selector, makesVisible] of [
    ["makeKeyAndVisible", true],
    ["makeKeyWindow", false],
  ] as const)
    method(WINDOW, false, selector, async (self) => {
      const previous = state.window;
      await ctx.services.appearance.get().makeKey(self);
      if (previous && previous !== self) {
        await send(previous, "resignKeyWindow");
        await announce(WindowNotification.ResignKey, previous);
      }
      if (previous !== self) {
        await send(self, "becomeKeyWindow");
        await announce(WindowNotification.BecomeKey, self);
      }
      if (makesVisible) await show(self);
    });
  method(WINDOW, false, "nextResponder", () =>
    send(classPointer(names, "UIApplication"), "sharedApplication", [], true),
  );
  for (const selector of ["becomeKeyWindow", "resignKeyWindow"])
    method(WINDOW, false, selector, () => undefined);
  method(WINDOW, false, "isKeyWindow", (self) => Number(state.window === self));
  method(WINDOW, false, "init", (self) =>
    send(
      self,
      "initWithFrame:",
      [0, 0, ctx.phoneScreen.width, ctx.phoneScreen.height].map(floatBits),
    ),
  );
  const hide = lookup(classPointer(names, VIEW), "setHidden:");
  method(WINDOW, false, "setHidden:", async (self, args) => {
    await callImplementation(hide, self, args);
    const hidden = (args(Argument.First) & BOOL_MASK) !== 0;
    if (hidden && visible.delete(self)) await announce(WindowNotification.BecomeHidden, self);
    else if (!hidden) await show(self);
  });
  method(WINDOW, false, "canResizeToFitContent", (self) =>
    stored.get(self, "canResizeToFitContent"),
  );
  method(WINDOW, false, "setCanResizeToFitContent:", (self, args) => {
    stored.set(self, "canResizeToFitContent", args(Argument.First) & BOOL_MASK);
  });
  const origin = (window: number): PointLike =>
    window ? [kit.data(window).frame[0], kit.data(window).frame[1]] : [0, 0];
  for (const [selector, toward] of [
    ["convertPoint:toWindow:", true],
    ["convertPoint:fromWindow:", false],
    ["convertRect:toWindow:", true],
    ["convertRect:fromWindow:", false],
  ] as const) {
    const rect = selector.startsWith("convertRect");
    method(
      WINDOW,
      false,
      selector,
      structureMethod((self, args, out) => {
        const values = (rect ? RECTANGLE_WORDS : POINT_WORDS).map((index) =>
          floatFromBits(args(index)),
        );
        const other = args(values.length);
        const [fromX, fromY] = origin(toward ? self : other);
        const [toX, toY] = origin(toward ? other : self);
        const [x = 0, y = 0, ...size] = values;
        writePoint(ctx.write, out, [x + fromX - toX, y + fromY - toY, ...size]);
      }),
    );
  }
}
