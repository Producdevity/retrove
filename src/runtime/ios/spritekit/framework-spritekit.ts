import type { FrameworkExports, FrameworkHost } from "../frameworks/framework";
import { installSpriteKit } from "./install";

export function install({ core, service }: FrameworkHost): FrameworkExports {
  installSpriteKit(core, service);
  return {};
}
