import type { UiContext } from "../touch/context";
import { installContainment } from "./containment";
import { installControllerProperties } from "./properties";

export function installControllerExtras(ctx: UiContext): void {
  installControllerProperties(ctx);
  installContainment(ctx);
}
