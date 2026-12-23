import type { FrameworkExports, FrameworkHost } from "../../frameworks/framework";
import type { ExtrasHost } from "./extras-host";
import { fileSecurityFunctions } from "./file-security";
import { localeCodeFunctions } from "./locale-code-functions";
import { machPortFunctions } from "./mach-ports";
import { messagePortFunctions } from "./message-port-functions";
import { plugInFunctions } from "./plug-ins";
import { urlEnumeratorFunctions } from "./url-enumerators";

/** The parts of CoreFoundation few apps use: ports, plug-ins, file security, URL enumerators. */
export function install({ core, foundation }: FrameworkHost): FrameworkExports {
  const { cf } = foundation;
  const host: ExtrasHost = {
    cf: cf.host,
    functions: cf.funcs,
    sources: core.late.runLoopSources(),
    dispatch: core.late.dispatch,
    threadId: core.ownership.threadId,
    system: (name, args) => {
      const result = core.options.sys?.funcs[name]?.((index) => args[index] ?? 0);
      return typeof result === "number" ? result : undefined;
    },
  };
  const machPorts = machPortFunctions(host);
  foundation.foundation.loopSources.add(machPorts.loopSource);
  return {
    functions: {
      ...messagePortFunctions(host),
      ...machPorts.functions,
      ...plugInFunctions(host),
      ...fileSecurityFunctions(host),
      ...urlEnumeratorFunctions(host),
      ...localeCodeFunctions(host),
    },
  };
}
