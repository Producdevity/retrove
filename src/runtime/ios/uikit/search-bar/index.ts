import { floatBits, floatFromBits } from "../../abi/scalars";
import { type HostMethod } from "../../objc/host";
import { ControlEvent } from "../control-actions";
import { objectResult } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import { Action, CLASS, FLEXIBLE_WIDTH, Frame, Metrics, Slot } from "./constants";
import { installSearchAppearance } from "./appearance";
import { installDelegateForwarding } from "./delegate";
import { SearchLayout } from "./layout";
import { installSearchRows } from "./rows";

const GUEST_BUTTON = "UIButton";
const FIELD_CLASS = "UITextField";
const CONTROL_SELECTORS: readonly (readonly [string, string, number])[] = [
  [Slot.Cancel, Action.Cancel, ControlEvent.UpInside],
  [Slot.Bookmark, Action.Bookmark, ControlEvent.UpInside],
  [Slot.Results, Action.Results, ControlEvent.UpInside],
];

/** UISearchBar: a text field with cancel, bookmark, results and scope controls around it. */
export function installSearchBars(ctx: UiContext): void {
  const { stored, send } = ctx,
    method = (selector: string, body: HostMethod) => ctx.method(CLASS, false, selector, body),
    layout = new SearchLayout(ctx);
  const make = async (name: string, selector: string, args: number[]): Promise<number> =>
    objectResult(await send(ctx.alloc(classPointer(ctx.names, name)), selector, args));
  const attach = async (self: number, slot: string, child: number): Promise<void> => {
    stored.set(self, slot, child);
    await send(self, "addSubview:", [child]);
    await send(child, "release");
  };
  const setup = async (self: number, frame: readonly number[]): Promise<number> => {
    ctx.kit.setFrame(self, [
      frame[Frame.X] ?? 0,
      frame[Frame.Y] ?? 0,
      frame[Frame.Width] || ctx.phoneScreen.width,
      frame[Frame.Height] || Metrics.Row,
    ]);
    await send(self, "setAutoresizingMask:", [FLEXIBLE_WIDTH]);
    const field = await make(FIELD_CLASS, "initWithFrame:", [0, 0, 0, 0]);
    await attach(self, Slot.Field, field);
    await send(field, "setDelegate:", [self]);
    await send(field, "addTarget:action:forControlEvents:", [
      self,
      ctx.selector(Action.Changed),
      ControlEvent.EditingChanged,
    ]);
    for (const [slot, action, events] of CONTROL_SELECTORS) {
      const button = await make(GUEST_BUTTON, "initWithFrame:", [0, 0, 0, 0].map(floatBits));
      await send(button, "addTarget:action:forControlEvents:", [
        self,
        ctx.selector(action),
        events,
      ]);
      await attach(self, slot, button);
    }
    await layout.configure(self);
    return self;
  };
  ctx.hostClass(CLASS, "UIView");
  method("init", (self) => setup(self, []));
  method("initWithFrame:", (self, args) =>
    setup(
      self,
      [Frame.X, Frame.Y, Frame.Width, Frame.Height].map((index) => floatFromBits(args(index))),
    ),
  );
  installSearchRows(ctx, layout);
  installSearchAppearance(ctx);
  installDelegateForwarding(ctx);
  layout.install(method);
  method("dealloc", async (self) => {
    await stored.dispose(self);
    return ctx.deallocateView(self);
  });
}
