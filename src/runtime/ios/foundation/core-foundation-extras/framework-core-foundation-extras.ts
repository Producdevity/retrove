import type { FrameworkExports, FrameworkHost } from "../../frameworks/framework";
import { extrasHost } from "./extras-host";
import { fileSecurityFunctions } from "./file-security";
import { localeCodeFunctions } from "./locale-code-functions";
import { machPortFunctions } from "./mach-ports";
import { messagePortFunctions } from "./message-port-functions";
import { plugInFunctions } from "./plug-ins";
import { urlEnumeratorFunctions } from "./url-enumerators";

/** The parts of CoreFoundation few apps use: ports, plug-ins, file security, URL enumerators. */
export function install(framework: FrameworkHost): FrameworkExports {
  const host = extrasHost(framework);
  const machPorts = machPortFunctions(host);
  framework.foundation.foundation.loopSources.add(machPorts.loopSource);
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
