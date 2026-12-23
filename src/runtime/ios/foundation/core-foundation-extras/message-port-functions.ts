import { allocatorDenied } from "../core-foundation/allocator";
import { Argument } from "../core-foundation/types";
import type { ExtrasHost, Functions } from "./extras-host";
import { MessagePorts } from "./message-ports";

const { First, Second, Third, Fourth, Fifth } = Argument;

/** CFMessagePort within the app. */
export function messagePortFunctions(host: ExtrasHost): Functions {
  const ports = new MessagePorts(host),
    { cf } = host;
  const names = new Map<string, number>();
  const nameOf = (pointer: number): string => (pointer ? cf.text(pointer) : "");
  return {
    _CFMessagePortCreateLocal: async (a) => {
      const [allocator, name, callout, context, output] = [First, Second, Third, Fourth, Fifth].map(
        (index) => a(index),
      );
      const flag = (freed: boolean): void => {
        if (output) cf.cpu.write(output, Uint8Array.of(Number(freed)));
      };
      if (allocatorDenied(cf, allocator ?? 0)) {
        flag(true);
        return 0;
      }
      const { port, existed } = await ports.createLocal(
        nameOf(name ?? 0),
        callout ?? 0,
        context ?? 0,
      );
      flag(existed);
      return port;
    },
    _CFMessagePortCreateRemote: (a) =>
      allocatorDenied(cf, a(First)) ? 0 : ports.createRemote(nameOf(a(Second))),
    _CFMessagePortCreateRunLoopSource: (a) =>
      allocatorDenied(cf, a(First)) ? 0 : ports.source(a(Second)),
    _CFMessagePortGetContext: (a) => ports.get(a(First))?.context.write(a(Second)),
    _CFMessagePortGetInvalidationCallBack: (a) => ports.get(a(First))?.invalidation ?? 0,
    _CFMessagePortGetName: (a) => {
      const name = ports.get(a(First))?.name;
      if (!name) return 0;
      const known = names.get(name) ?? cf.makeString(name);
      names.set(name, known);
      return known;
    },
    _CFMessagePortInvalidate: (a) => ports.invalidate(a(First)),
    _CFMessagePortIsRemote: (a) => Number(ports.get(a(First))?.local === false),
    _CFMessagePortIsValid: (a) => Number(ports.get(a(First))?.valid ?? false),
    _CFMessagePortSendRequest: (a) => ports.send(a),
    _CFMessagePortSetDispatchQueue: (a) => ports.setQueue(a(First), a(Second)),
    _CFMessagePortSetInvalidationCallBack: (a) => ports.setInvalidation(a(First), a(Second)),
    _CFMessagePortSetName: (a) => Number(ports.rename(a(First), nameOf(a(Second)))),
  };
}
