import { floatBits, floatFromBits } from "../../abi/scalars";
import { Argument, type GuestArguments } from "../../objc/host";
import { objectResult } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import type { Rect } from "../touch/view-data";

const VIEW = "UIView";
const YES = 1;
const RECT_WORDS = 4;
/** Where the cap insets of resizableSnapshotViewFromRect:… start: after a CGRect and a flag. */
const CAP_INSETS = 5;
type DrawIn = readonly [x: number, y: number, width: number, height: number];
const floats = (args: GuestArguments, from: number): DrawIn => {
  const at = (word: number) => floatFromBits(args(from + word));
  return [at(Argument.First), at(Argument.Second), at(Argument.Third), at(Argument.Fourth)];
};

/** Pictures of a view tree: snapshot views and drawViewHierarchyInRect:. */
export function installSnapshots(ctx: UiContext): void {
  const { method, kit, send, services, names } = ctx;
  const images = () => services.imageViews.get();
  /** Draws `view` with `source`, a part of its bounds, filling `target` of the current context. */
  const drawInto = async (view: number, source: Rect, target: DrawIn): Promise<boolean> => {
    const graphics = ctx.getCoreGraphics();
    const context = graphics?.currentContext();
    if (!graphics || !context) return false;
    const [sx, sy, sw, sh] = source,
      [x, y, width, height] = target;
    if (!(sw > 0) || !(sh > 0)) return false;
    graphics.currentCanvas()?.save();
    graphics.currentCanvas()?.translate(x, y);
    graphics.currentCanvas()?.scale(width / sw, height / sh);
    graphics.currentCanvas()?.translate(-sx, -sy);
    try {
      await images().renderInto(context, view);
    } finally {
      graphics.currentCanvas()?.restore();
    }
    return true;
  };
  const hasGl = (view: number): boolean => {
    const { layer, children } = kit.data(view);
    const className = layer ? ctx.className(layer) : "";
    return className === "CAEAGLLayer" || children.some((child) => hasGl(child));
  };
  const image = async (view: number, source: Rect): Promise<number> => {
    const contexts = ctx.getCoreGraphics()?.imageContexts;
    const [, , width, height] = source;
    if (!contexts || !(width > 0) || !(height > 0)) return 0;
    contexts.begin(width, height, ctx.phoneScreen.scale);
    try {
      await drawInto(view, source, [0, 0, width, height]);
      return await images().fromContext();
    } finally {
      await contexts.end();
    }
  };
  const imageView = async (picture: number, size: readonly number[]): Promise<number> => {
    const pointer = ctx.alloc(classPointer(names, "UIImageView"));
    await send(pointer, "initWithImage:", [picture]);
    await send(pointer, "setFrame:", [0, 0, ...size].map(floatBits));
    return ctx.autorelease(pointer);
  };
  const snapshot = async (view: number): Promise<number> => {
    const { bounds } = kit.data(view);
    const [, , width, height] = bounds;
    return imageView(await image(view, bounds), [width, height]);
  };
  method(VIEW, false, "drawViewHierarchyInRect:afterScreenUpdates:", async (self, args) => {
    const drawn = await drawInto(self, kit.data(self).bounds, floats(args, 0));
    // iOS answers NO when some content is missing, which OpenGL ES content is here.
    return Number(drawn && !hasGl(self));
  });
  method(VIEW, false, "snapshotViewAfterScreenUpdates:", (self) => snapshot(self));
  method(
    VIEW,
    false,
    "resizableSnapshotViewFromRect:afterScreenUpdates:withCapInsets:",
    async (self, args) => {
      const [x, y, width, height] = floats(args, 0);
      const picture = await image(self, [x, y, width, height]);
      const insets = Array.from({ length: RECT_WORDS }, (_, word) => args(CAP_INSETS + word));
      const resizable = picture
        ? objectResult(await send(picture, "resizableImageWithCapInsets:", insets))
        : 0;
      return imageView(resizable, [width, height]);
    },
  );
  method("UIScreen", false, "snapshotViewAfterScreenUpdates:", (_self, args) =>
    ctx.state.window
      ? send(ctx.state.window, "snapshotViewAfterScreenUpdates:", [args(Argument.First) || YES])
      : 0,
  );
}
