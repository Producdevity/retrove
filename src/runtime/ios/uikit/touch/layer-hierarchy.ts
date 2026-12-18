import { doubleBits, doubleFromBits, floatFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import type { UiContext } from "./context";
import { readRectangle } from "./geometry";
import { pointMethod } from "./helpers";
import type { Point, Rect } from "./view-data";

const LAYER_CLASS = "CALayer";
const ALPHA_CUTOFF = 0.01;
const RECT_ARGUMENTS = 4;

/** CALayer's sublayer ordering, coordinate conversion, hit testing and display and layout calls. */
export function installLayerHierarchy(ctx: UiContext): void {
  installOrdering(ctx);
  installConversions(ctx);
  installHitTesting(ctx);
  installLifecycle(ctx);
}

function installOrdering(ctx: UiContext): void {
  const { method, kit, send } = ctx;
  const { data } = kit;
  const place = (parent: number, child: number, index: number) => {
    if (!child) return;
    kit.attach(parent, child);
    const siblings = data(parent).children;
    siblings.splice(siblings.indexOf(child), 1);
    siblings.splice(Math.min(index, siblings.length), 0, child);
  };
  const beside = (parent: number, child: number, sibling: number, after: number) => {
    if (child === sibling) return;
    const index = data(parent).children.indexOf(sibling);
    const without = data(parent).children.filter((pointer) => pointer !== child);
    const target = without.indexOf(sibling);
    place(parent, child, index < 0 ? without.length : target + after);
  };
  method(LAYER_CLASS, false, "insertSublayer:atIndex:", (self, args) =>
    place(self, args(Argument.First), args(Argument.Second)),
  );
  method(LAYER_CLASS, false, "insertSublayer:above:", (self, args) =>
    beside(self, args(Argument.First), args(Argument.Second), 1),
  );
  method(LAYER_CLASS, false, "insertSublayer:below:", (self, args) =>
    beside(self, args(Argument.First), args(Argument.Second), 0),
  );
  method(LAYER_CLASS, false, "replaceSublayer:with:", async (self, args) => {
    const old = args(Argument.First),
      next = args(Argument.Second);
    const index = data(self).children.indexOf(old);
    if (index < 0 || old === next) return;
    place(self, next, index);
    await send(old, "removeFromSuperlayer");
  });
  method(LAYER_CLASS, false, "setSublayers:", async (self, args) => {
    for (const child of [...data(self).children]) await send(child, "removeFromSuperlayer");
    for (const child of args(Argument.First) ? ctx.collections.items(args(Argument.First)) : [])
      kit.attach(self, child);
  });
}

function installConversions(ctx: UiContext): void {
  const { method, kit, geo } = ctx;
  const { data } = kit;
  const owner = (layer: number) => data(layer).backingView || layer;
  const root = (layer: number) => {
    let top = layer;
    while (data(top).parent) top = data(top).parent;
    return top;
  };
  const endpoints = (self: number, other: number, fromOther: boolean) => {
    const target = other || root(self);
    return fromOther ? [owner(target), owner(self)] : [owner(self), owner(target)];
  };
  for (const [selector, fromOther] of [
    ["convertPoint:fromLayer:", true],
    ["convertPoint:toLayer:", false],
  ] as const)
    method(
      LAYER_CLASS,
      false,
      selector,
      pointMethod(ctx, (self, args) => {
        const [from = 0, to = 0] = endpoints(self, args(Argument.Third), fromOther);
        return geo.convertPoint([floatFromBits(args(0)), floatFromBits(args(1))], from, to);
      }),
    );
  for (const [selector, fromOther] of [
    ["convertRect:fromLayer:", true],
    ["convertRect:toLayer:", false],
  ] as const)
    method(
      LAYER_CLASS,
      false,
      selector,
      pointMethod(ctx, (self, args) => {
        const [from = 0, to = 0] = endpoints(self, args(RECT_ARGUMENTS), fromOther);
        const [x, y, width, height] = readRectangle(args);
        const corners = [
          [x, y],
          [x + width, y],
          [x, y + height],
          [x + width, y + height],
        ].map(([cx = 0, cy = 0]) => geo.convertPoint([cx, cy], from, to));
        const left = Math.min(...corners.map((corner) => corner[0]));
        const top = Math.min(...corners.map((corner) => corner[1]));
        return [
          left,
          top,
          Math.max(...corners.map((corner) => corner[0])) - left,
          Math.max(...corners.map((corner) => corner[1])) - top,
        ];
      }),
    );
  // Every layer follows the one global clock, so a time is the same in all of them.
  for (const selector of ["convertTime:fromLayer:", "convertTime:toLayer:"])
    method(LAYER_CLASS, false, selector, (_, args) => doubleBits(doubleFromBits(args(0), args(1))));
}

function contains([left, top, width, height]: Rect, x: number, y: number): boolean {
  return x >= left && y >= top && x < left + width && y < top + height;
}

function installHitTesting(ctx: UiContext): void {
  const { method, kit, geo } = ctx;
  const { data } = kit;
  const owner = (layer: number) => data(data(layer).backingView || layer);
  const search = (layer: number, point: Point): number => {
    const state = owner(layer);
    if (state.hidden || state.alpha <= ALPHA_CUTOFF) return 0;
    const local = geo.fromParent(state, point);
    if (!contains(state.bounds, ...local)) return 0;
    for (const child of data(layer).children.toReversed()) {
      const found = search(child, local);
      if (found) return found;
    }
    return layer;
  };
  method(LAYER_CLASS, false, "hitTest:", (self, args) =>
    search(self, [floatFromBits(args(0)), floatFromBits(args(1))]),
  );
  method(LAYER_CLASS, false, "containsPoint:", (self, args) =>
    Number(contains(owner(self).bounds, floatFromBits(args(0)), floatFromBits(args(1)))),
  );
}

function installLifecycle(ctx: UiContext): void {
  const { method, kit, send, helpers } = ctx;
  const { data } = kit;
  const delegateOf = async (self: number): Promise<number> => Number(await send(self, "delegate"));
  const tell = async (self: number, selector: string): Promise<void> => {
    const delegate = await delegateOf(self);
    if (delegate && helpers.responds(delegate, selector)) await send(delegate, selector, [self]);
  };
  method(LAYER_CLASS, false, "needsDisplay", (self) => Number(data(self).needsDisplay));
  method(LAYER_CLASS, false, "needsLayout", (self) => Number(data(self).needsLayout));
  method(LAYER_CLASS, false, "setNeedsDisplayInRect:", (self) => {
    data(self).needsDisplay = true;
  });
  method(LAYER_CLASS, false, "display", async (self) => {
    await tell(self, "displayLayer:");
    data(self).needsDisplay = false;
  });
  method(LAYER_CLASS, false, "displayIfNeeded", async (self) => {
    if (data(self).needsDisplay) await send(self, "display");
  });
  method(LAYER_CLASS, false, "layoutSublayers", (self) => tell(self, "layoutSublayersOfLayer:"));
  method(LAYER_CLASS, false, "layoutIfNeeded", async (self) => {
    const view = data(self).backingView;
    if (view) await send(view, "layoutIfNeeded");
    else if (data(self).needsLayout) {
      data(self).needsLayout = false;
      await send(self, "layoutSublayers");
    }
  });
  method(LAYER_CLASS, false, "drawInContext:", () => undefined);
  // Only CAScrollLayer ancestors scroll, and layers here have none.
  method(LAYER_CLASS, false, "scrollPoint:", () => undefined);
  method(LAYER_CLASS, false, "scrollRectToVisible:", () => undefined);
  method(LAYER_CLASS, false, "initWithLayer:", (self) => send(self, "init"));
  method(LAYER_CLASS, false, "presentationLayer", (self) => self);
  method(LAYER_CLASS, false, "modelLayer", (self) => self);
  method(LAYER_CLASS, false, "contentsAreFlipped", () => 0);
  method(
    LAYER_CLASS,
    false,
    "preferredFrameSize",
    pointMethod(ctx, (self) => {
      const [, , width, height] = data(data(self).backingView || self).bounds;
      return [width, height];
    }),
  );
  method(LAYER_CLASS, false, "animationKeys", (self) => {
    const keys = ctx.services.basicAnimations.get().keys(self);
    return keys.length ? ctx.collections.array(keys.map((key) => ctx.string(key))) : 0;
  });
  method(LAYER_CLASS, false, "actionForKey:", () => 0);
  method(LAYER_CLASS, false, "shouldArchiveValueForKey:", () => 1);
  method(LAYER_CLASS, true, "defaultActionForKey:", () => 0);
  method(LAYER_CLASS, true, "defaultValueForKey:", () => 0);
  method(LAYER_CLASS, true, "needsDisplayForKey:", () => 0);
}
