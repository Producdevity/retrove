import type { FrameworkExports, FrameworkHost } from "../frameworks/framework";
import { installCoreData } from "./install";
import { STRINGS } from "./symbols";

export function install({ core, service, foundation }: FrameworkHost): FrameworkExports {
  const { resolveData } = installCoreData(core, service, foundation);
  return { strings: STRINGS, data: resolveData };
}
