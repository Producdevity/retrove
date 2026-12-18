import { floatBits } from "../../abi/scalars";
import type { UiContext } from "../touch/context";
import type { PageControllers } from "./controller";
import { Direction, Orientation } from "./constants";

/** setViewControllers:direction:animated:completion: */
export async function setPages(
  ctx: UiContext,
  pages: PageControllers,
  self: number,
  next: number,
  direction: number,
  animated: boolean,
  block: number,
): Promise<void> {
  const state = pages.get(self),
    old = state.pages[state.current] ?? 0;
  if (state.sliding) await state.sliding.finish(true);
  const around = await pages.around(self, next),
    done = block ? await ctx.copyBlock(block) : 0;
  const finish = async (appear: boolean): Promise<void> => {
    state.sliding = undefined;
    await pages.arrange(self, around, next);
    if (appear) await pages.appear(self, next, old, false);
    if (done) {
      await ctx.callBlock(done, [1]);
      await ctx.releaseBlock(done);
    }
  };
  if (!animated || !state.container || !old || old === next) {
    await finish(true);
    return;
  }
  const forward = direction === Direction.Forward,
    sliding = forward ? [old, next] : [next, old];
  await pages.arrange(self, sliding, old);
  await pages.appear(self, next, old, true);
  state.sliding = { next, finish };
  const target = forward ? pages.stride(self) : 0,
    axis = state.orientation === Orientation.Vertical;
  await ctx.send(state.scroll, "setContentOffset:animated:", [
    ...(axis ? [0, target] : [target, 0]).map(floatBits),
    1,
  ]);
}
