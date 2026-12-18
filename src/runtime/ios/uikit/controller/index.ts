import type { UiContext } from "../touch/context";
import { installStoryboards } from "../storyboard";
import { installContainment } from "./containment";
import { installControllerProperties } from "./properties";

export function installControllerExtras(ctx: UiContext): void {
  installControllerProperties(ctx);
  installContainment(ctx);
  installStoryboards(ctx);
}
