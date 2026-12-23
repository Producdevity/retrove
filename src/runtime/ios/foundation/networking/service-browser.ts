import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";

const BROWSER = "NSNetServiceBrowser";
const LOCAL_DOMAIN = "local.";
interface Browser {
  delegate: number;
  peerToPeer: boolean;
  searching: boolean;
}

/** Searches start and stop as on a network where nobody offers a service: nothing is ever found. */
export function installServiceBrowser(ctx: FoundationContext): void {
  const { method } = ctx;
  ctx.hostClass(BROWSER, "NSObject");
  const browsers = new Map<number, Browser>();
  const get = (self: number): Browser => {
    let browser = browsers.get(self);
    if (!browser)
      browsers.set(self, (browser = { delegate: 0, peerToPeer: false, searching: false }));
    return browser;
  };
  /** Tells the delegate on a later turn of the run loop. */
  const report = (self: number, selector: string, ...args: number[]): void => {
    ctx.retain(self);
    for (const object of args) ctx.retain(object);
    ctx.state.mainRequests.push(async () => {
      const { delegate } = get(self);
      if (delegate) await ctx.send(delegate, selector, [self, ...args], true);
      for (const object of [...args, self]) await ctx.release(object);
    });
  };
  const start = (self: number): boolean => {
    const browser = get(self);
    if (browser.searching) return false;
    browser.searching = true;
    report(self, "netServiceBrowserWillSearch:");
    return true;
  };
  method(BROWSER, false, "init", (self) => {
    get(self);
    return self;
  });
  method(BROWSER, false, "delegate", (self) => get(self).delegate);
  method(BROWSER, false, "setDelegate:", (self, args) => {
    get(self).delegate = args(Argument.First);
  });
  method(BROWSER, false, "includesPeerToPeer", (self) => Number(get(self).peerToPeer));
  method(BROWSER, false, "setIncludesPeerToPeer:", (self, args) => {
    get(self).peerToPeer = Boolean(args(Argument.First));
  });
  for (const selector of ["scheduleInRunLoop:forMode:", "removeFromRunLoop:forMode:"])
    method(BROWSER, false, selector, () => undefined);
  for (const selector of ["searchForBrowsableDomains", "searchForRegistrationDomains"])
    method(BROWSER, false, selector, (self) => {
      if (start(self))
        report(self, "netServiceBrowser:didFindDomain:moreComing:", ctx.string(LOCAL_DOMAIN));
    });
  method(BROWSER, false, "searchForServicesOfType:inDomain:", (self) => {
    start(self);
  });
  method(BROWSER, false, "stop", (self) => {
    const browser = get(self);
    if (!browser.searching) return;
    browser.searching = false;
    report(self, "netServiceBrowserDidStopSearch:");
  });
  method(BROWSER, false, "dealloc", (self) => {
    browsers.delete(self);
    ctx.destroy(self);
  });
}
