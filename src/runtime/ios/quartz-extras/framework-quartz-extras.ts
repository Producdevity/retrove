import { selfNamed, type FrameworkExports, type FrameworkHost } from "../frameworks/framework";
import { AxisKey, fontFunctions } from "./font-functions";
import { spaceFunctions } from "./space-functions";

/** The parts of Core Graphics few apps use besides documents. */
export function install(host: FrameworkHost): FrameworkExports {
  return {
    functions: { ...fontFunctions(host), ...spaceFunctions(host) },
    strings: new Map(selfNamed(Object.values(AxisKey).join(" "))),
  };
}
