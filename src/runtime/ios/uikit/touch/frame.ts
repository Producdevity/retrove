import { inOrder, type Pump } from "../../runtime/in-order";
import type { UiContext } from "./context";
import type { Layout } from "./views";

/** Moves animations on, lays out and draws what changed. */
export function createFrame(ctx: UiContext, layout: Layout): () => Promise<void> | undefined {
  const { state, services } = ctx;
  const pumps: readonly Pump[] = [
    () => services.animationGroups.get().pump(),
    () => services.basicAnimations.get().pump(),
    () => services.scrollers.get().pump(),
    () => (state.window ? layout(state.window) : undefined),
    () => services.imageViews.get().render(state.window),
    () => services.textFields.get().pump(),
    () => {
      services.webViews.get().render();
      return undefined;
    },
  ];
  return () => inOrder(pumps);
}
