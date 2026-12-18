import { Argument } from "../../objc/host";
import { objectResult } from "../host";
import type { UiContext } from "../touch/context";

const CONTAINERS = ["UINavigationController", "UITabBarController"] as const;
const VIEW_CONTROLLERS = "UIViewControllers";
const NO_ANIMATION = 0;

/** Navigation and tab bar controllers in a storyboard list their root controllers inline. */
export function installContainerCoding(ctx: UiContext): void {
  const { method, send } = ctx;
  for (const name of CONTAINERS)
    method(name, false, "initWithCoder:", async (self, args) => {
      const coder = args(Argument.First);
      await ctx.services.controllerNibs.get().decode(self, coder);
      const children = objectResult(
        await send(coder, "decodeObjectForKey:", [ctx.string(VIEW_CONTROLLERS)]),
      );
      if (children) await send(self, "setViewControllers:animated:", [children, NO_ANIMATION]);
      return self;
    });
}
