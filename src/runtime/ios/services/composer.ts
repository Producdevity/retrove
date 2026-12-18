import { Argument } from "../objc/host";
import { replyLater, type ServiceHost } from "./host";

const PARENT = "UIViewController";
/** TWTweetComposeViewControllerResultCancelled and SLComposeViewControllerResultCancelled. */
const CANCELLED = 0;

/**
 * A social composer on a device with no account: shown anyway, it is cancelled. `release`
 * frees what the subclass keeps per instance.
 */
export function installComposer(
  host: ServiceHost,
  className: string,
  release: (self: number) => Promise<void> = async () => undefined,
): void {
  host.hostClass(className, PARENT);
  const handlers = new Map<number, number>();
  const take = (self: number): number => {
    const handler = handlers.get(self) ?? 0;
    handlers.delete(self);
    return handler;
  };
  const replace = async (self: number, handler: number): Promise<void> => {
    const old = take(self);
    if (handler) handlers.set(self, handler);
    if (old) await host.releaseBlock(old);
  };
  for (const selector of ["setInitialText:", "addImage:", "addURL:"])
    host.method(className, false, selector, () => 1);
  for (const selector of ["removeAllImages", "removeAllURLs"])
    host.method(className, false, selector, () => 1);
  host.method(className, false, "completionHandler", (self) => handlers.get(self) ?? 0);
  host.method(className, false, "setCompletionHandler:", async (self, args) => {
    const block = args(Argument.First);
    await replace(self, block ? await host.copyBlock(block) : 0);
  });
  const close = async (self: number): Promise<void> => {
    const handler = handlers.get(self) ?? 0;
    if (handler) await replyLater(host, handler, () => [CANCELLED]);
    else await host.send(self, "dismissModalViewControllerAnimated:", [1]);
  };
  host.method(className, false, "viewDidAppear:", (self) => {
    host.later(() => close(self));
  });
  host.method(className, false, "dealloc", async (self) => {
    await replace(self, 0);
    await release(self);
    await host.deallocAs(PARENT, self);
  });
}
