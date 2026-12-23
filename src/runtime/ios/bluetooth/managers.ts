import type { FrameworkHost } from "../frameworks/framework";
import { queuedSend } from "../frameworks/helpers";
import { Argument } from "../objc/host";
import { delegateAccessors } from "../services/host";
import { STATE_UNSUPPORTED } from "./constants";

/** A manager that tells its delegate once, on the queue it was given, that there is no radio. */
export function installManager(
  framework: FrameworkHost,
  className: string,
  stateChanged: string,
): void {
  const { service: host } = framework;
  const send = queuedSend(framework);
  const delegates = new Map<number, number>();
  host.hostClass(className, "NSObject");
  delegateAccessors(host, className, delegates);
  host.method(className, false, "state", () => STATE_UNSUPPORTED);
  const start = (self: number, delegate: number, queue: number): number => {
    if (delegate) delegates.set(self, delegate);
    send(
      queue,
      () => delegates.get(self) ?? 0,
      stateChanged,
      () => [self],
    );
    return self;
  };
  host.method(className, false, "init", (self) => start(self, 0, 0));
  for (const selector of ["initWithDelegate:queue:", "initWithDelegate:queue:options:"])
    host.method(className, false, selector, (self, args) =>
      start(self, args(Argument.First), args(Argument.Second)),
    );
  host.method(className, false, "dealloc", (self) => {
    delegates.delete(self);
    host.destroy(self);
  });
}
