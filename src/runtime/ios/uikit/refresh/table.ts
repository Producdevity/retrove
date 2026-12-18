import { floatBits } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import type { UiContext } from "../touch/context";
import { Metrics, Slot } from "./constants";

const TABLE_CONTROLLER = "UITableViewController";
export const ATTACH = "_attachRefreshControl";

/** UITableViewController.refreshControl: the control sits above the table's first row. */
export function installTableRefresh(ctx: UiContext): void {
  const { stored, send } = ctx,
    method = (selector: string, body: HostMethod) =>
      ctx.method(TABLE_CONTROLLER, false, selector, body);
  const attach = async (self: number): Promise<void> => {
    const view = ctx.state.controllerViews.get(self),
      control = stored.get(self, Slot.Refresh);
    if (!view || !control || ctx.kit.data(control).parent === view) return;
    const [, , width] = ctx.kit.data(view).bounds;
    await send(control, "setFrame:", [0, -Metrics.Height, width, Metrics.Height].map(floatBits));
    await send(view, "insertSubview:atIndex:", [control, 0]);
  };
  method("refreshControl", (self) => stored.get(self, Slot.Refresh));
  method("setRefreshControl:", async (self, args) => {
    const previous = stored.get(self, Slot.Refresh);
    if (previous) await send(previous, "removeFromSuperview");
    await stored.hold(self, Slot.Refresh, args(Argument.First));
    await attach(self);
  });
  method(ATTACH, attach);
}
