import type { UiContext } from "../touch/context";
import { installConstraintCoding } from "./coding";
import { installConstraintClass } from "./constraint-class";
import { AutoLayout } from "./engine";
import { installIntrinsicSizes } from "./intrinsic";
import { installViewConstraints } from "./view-api";

/** NSLayoutConstraint, UIView's constraint API and the solver behind layoutSubviews. */
export function installAutoLayout(ctx: UiContext): AutoLayout {
  const layout = new AutoLayout(ctx);
  ctx.services.autoLayout.set(layout);
  installConstraintClass(ctx, layout);
  installConstraintCoding(ctx, layout.constraints);
  installViewConstraints(ctx, layout);
  installIntrinsicSizes(ctx, (view) => layout.invalidate(view));
  return layout;
}
