import { Argument } from "../objc/host";
import { replyLater, type ServiceHost } from "./host";

const CLASS = "TWTweetComposeViewController";
const PARENT = "UIViewController";
/** TWTweetComposeViewControllerResultCancelled. */
const CANCELLED = 0;

/** The tweet composer on a device with no Twitter account; shown anyway, it is cancelled. */
export function installTweetComposer(host: ServiceHost): void {
  host.hostClass(CLASS, PARENT);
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
  host.method(CLASS, true, "canSendTweet", () => 0);
  for (const selector of ["setInitialText:", "addImage:", "addURL:"])
    host.method(CLASS, false, selector, () => 1);
  for (const selector of ["removeAllImages", "removeAllURLs"])
    host.method(CLASS, false, selector, () => 1);
  host.method(CLASS, false, "completionHandler", (self) => handlers.get(self) ?? 0);
  host.method(CLASS, false, "setCompletionHandler:", async (self, args) => {
    const block = args(Argument.First);
    await replace(self, block ? await host.copyBlock(block) : 0);
  });
  const close = async (self: number): Promise<void> => {
    const handler = handlers.get(self) ?? 0;
    if (handler) await replyLater(host, handler, () => [CANCELLED]);
    else await host.send(self, "dismissModalViewControllerAnimated:", [1]);
  };
  host.method(CLASS, false, "viewDidAppear:", (self) => {
    host.later(() => close(self));
  });
  host.method(CLASS, false, "dealloc", async (self) => {
    await replace(self, 0);
    await host.deallocAs(PARENT, self);
  });
}
