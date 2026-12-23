import type { FrameworkExports, FrameworkHost } from "../../frameworks/framework";
import { installReflectionMap } from "./reflection";
import { installSkybox } from "./skybox";

/** GLKit's effects that draw with a cube map. */
export function install({ core }: FrameworkHost): FrameworkExports {
  const { effects } = core.late.bindings;
  if (!effects) throw new Error("GLKit's effects are not ready.");
  installReflectionMap(effects);
  installSkybox(effects);
  return {};
}
