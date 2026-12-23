import { ExceptionName, GuestRaise } from "../foundation/exceptions";
import type { FoundationHost } from "./host";

const PROXY_CLASS = "NSProxy";
const OBJECT_CLASS = "NSObject";
interface ProxyHost {
  hostClass(name: string, parent: string): number;
  readonly method: FoundationHost["method"];
  copyMethod(target: string, source: string, classMethod: boolean, selector: string): void;
}
export function installRootProxy(host: ProxyHost): void {
  host.hostClass(PROXY_CLASS, "");
  for (const selector of ["alloc", "allocWithZone:", "class", "self"])
    host.copyMethod(PROXY_CLASS, OBJECT_CLASS, true, selector);
  for (const selector of [
    "retain",
    "release",
    "autorelease",
    "retainCount",
    "dealloc",
    "class",
    "superclass",
    "self",
    "hash",
  ])
    host.copyMethod(PROXY_CLASS, OBJECT_CLASS, false, selector);
  host.method(PROXY_CLASS, false, "finalize", () => undefined);
  for (const selector of ["methodSignatureForSelector:", "forwardInvocation:"])
    host.method(PROXY_CLASS, false, selector, () => {
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        `*** -[${PROXY_CLASS} ${selector}] called!`,
      );
    });
}
