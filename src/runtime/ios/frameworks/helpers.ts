import { requiredGate } from "../objc/runtime-types";
import type { ServiceHost } from "../services/host";
import type { FrameworkHost } from "./framework";

/** Getters of objects that only the system makes: an app's own instance has nothing in them. */
export function emptyGetters(host: ServiceHost, className: string, names: string): void {
  for (const name of names.trim().split(/\s+/u)) host.method(className, false, name, () => 0);
}
/** Methods that have nothing to do in the state the device is in. */
export function idleMethods(host: ServiceHost, className: string, selectors: string): void {
  for (const selector of selectors.trim().split(/\s+/u))
    host.method(className, false, selector, () => undefined);
}

/** Sends an optional delegate message on a dispatch queue, or on the main run loop for 0. */
export type QueuedSend = (
  queue: number,
  delegate: () => number,
  selector: string,
  args: () => number[],
) => void;
export function queuedSend({ core, service }: FrameworkHost): QueuedSend {
  const { registry, messenger, memory, options, late } = core;
  const listens = (target: number, selector: string): boolean =>
    target !== 0 && registry.lookup(memory.read(target), selector) !== null;
  return (queue, delegate, selector, args) => {
    const target = delegate();
    if (!queue) {
      service.later(async () => {
        if (delegate()) await service.send(delegate(), selector, args(), true);
      });
      return;
    }
    if (!listens(target, selector)) return;
    const send = requiredGate(options.hostGate)(
      { name: "_objc_msgSend", library: "Retrove" },
      (a) => messenger.dispatch(a),
    );
    late.dispatch().enqueueFunction(queue, send, [target, registry.selector(selector), ...args()]);
  };
}
