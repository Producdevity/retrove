import { floatBits, floatFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { truthy } from "../gesture/arbitration";
import { postNotification } from "../notifications";
import { classPointer, type UiContext } from "../touch/context";
import { MenuArrow, menuFrameFor, MenuNotification, ZERO_RECT, type Rect } from "./menu-layout";

const CONTROLLER = "UIMenuController";
const ITEM = "UIMenuItem";
/** The actions the menu offers for editing, besides the app's own items. */
const STANDARD_ACTIONS = ["cut:", "copy:", "paste:", "select:", "selectAll:", "delete:"] as const;
const RECT_WORDS = 4;
const Slot = {
  Items: "menuItems",
  Visible: "visible",
  Arrow: "arrowDirection",
  Rect: "targetRect",
  View: "targetView",
  Frame: "menuFrame",
} as const;

/** UIMenuItem: a title and the action it sends. */
export function installMenuItems(ctx: UiContext): void {
  const { method, hostClass, stored } = ctx;
  hostClass(ITEM, "NSObject");
  stored.install(ITEM, [
    { kind: "object", name: "title", copy: true },
    { kind: "word", name: "action" },
  ]);
  method(ITEM, false, "init", (self) => self);
  method(ITEM, false, "initWithTitle:action:", async (self, args) => {
    await ctx.send(self, "setTitle:", [args(Argument.First)]);
    stored.set(self, "action", args(Argument.Second));
    return self;
  });
  method(ITEM, false, "dealloc", (self) => ctx.deallocObject(self));
}

/**
 * The shared editing menu. Nothing is drawn, but the state follows UIKit: the menu is only
 * visible with a target view and a first responder that handles one of its actions, and each
 * change is announced with the menu notifications.
 */
export function installMenuController(ctx: UiContext): void {
  const { method, hostClass, stored, names } = ctx;
  hostClass(CONTROLLER, "NSObject");
  stored.install(CONTROLLER, [
    { kind: "object", name: Slot.Items, copy: true },
    { kind: "word", name: Slot.Arrow, fallback: MenuArrow.Default },
    { kind: "floats", name: Slot.Frame, fallback: ZERO_RECT, setters: [] },
  ]);
  let shared = 0;
  method(CONTROLLER, true, "sharedMenuController", () => {
    shared ||= ctx.alloc(classPointer(names, CONTROLLER));
    return shared;
  });
  const announce = (self: number, name: string) => postNotification(ctx, name, self);
  const frameOf = (self: number): Rect => rectOf(stored.floats(self, Slot.Frame, ZERO_RECT));
  const setFrame = async (self: number, frame: Rect): Promise<void> => {
    const old = frameOf(self);
    stored.set(self, Slot.Frame, frame);
    if (old.some((value, index) => value !== frame[index]))
      await announce(self, MenuNotification.FrameChanged);
  };
  const actions = async (self: number): Promise<number[]> => {
    const responder = ctx.state.firstResponder;
    if (!responder) return [];
    const items = stored.get(self, Slot.Items);
    const selectors = [
      ...(items ? ctx.collections.items(items) : []).map((item) => stored.get(item, "action")),
      ...STANDARD_ACTIONS.map((name) => ctx.selector(name)),
    ];
    const performable: number[] = [];
    for (const action of selectors)
      if (Number(await ctx.send(responder, "targetForAction:withSender:", [action, self])))
        performable.push(action);
    return performable;
  };
  const place = async (self: number): Promise<Rect> => {
    const target = await ctx.sendStructure(
      stored.get(self, Slot.View),
      "convertRect:toView:",
      [...rectOf(stored.floats(self, Slot.Rect, ZERO_RECT)).map(floatBits), 0],
      RECT_WORDS,
    );
    return menuFrameFor(
      rectOf(target.map(floatFromBits)),
      (await actions(self)).length,
      stored.get(self, Slot.Arrow),
      ctx.phoneScreen.width,
    );
  };
  const change = async (self: number, visible: boolean): Promise<void> => {
    await announce(self, visible ? MenuNotification.WillShow : MenuNotification.WillHide);
    stored.set(self, Slot.Visible, Number(visible));
    await setFrame(self, visible ? await place(self) : ZERO_RECT);
    await announce(self, visible ? MenuNotification.DidShow : MenuNotification.DidHide);
  };
  const show = async (self: number, requested: boolean): Promise<void> => {
    if (requested === !!stored.get(self, Slot.Visible)) return;
    if (requested && !(stored.get(self, Slot.View) && (await actions(self)).length)) return;
    await change(self, requested);
  };
  for (const selector of ["setMenuVisible:", "setMenuVisible:animated:"])
    method(CONTROLLER, false, selector, (self, args) => show(self, truthy(args(Argument.First))));
  method(CONTROLLER, false, "isMenuVisible", (self) => stored.get(self, Slot.Visible));
  method(CONTROLLER, false, "setTargetRect:inView:", async (self, args) => {
    stored.set(
      self,
      Slot.Rect,
      [Argument.First, Argument.Second, Argument.Third, Argument.Fourth].map((index) =>
        floatFromBits(args(index)),
      ),
    );
    await stored.hold(self, Slot.View, args(Argument.Fifth));
    if (stored.get(self, Slot.Visible)) await setFrame(self, await place(self));
  });
  method(CONTROLLER, false, "update", async (self) => {
    if (!stored.get(self, Slot.Visible)) return;
    if ((await actions(self)).length) await setFrame(self, await place(self));
    else await change(self, false);
  });
}

function rectOf(values: readonly number[]): Rect {
  const [x = 0, y = 0, width = 0, height = 0] = values;
  return [x, y, width, height];
}
