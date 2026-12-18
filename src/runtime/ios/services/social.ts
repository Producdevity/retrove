import { Argument } from "../objc/host";
import { pointerResult } from "../objc/runtime-types";
import { installComposer } from "./composer";
import type { ServiceHost } from "./host";
import { installRequest } from "./requests";

const COMPOSER = "SLComposeViewController";
const REQUEST = "SLRequest";
const SERVICE_TYPES = {
  Facebook: "com.apple.social.facebook",
  Twitter: "com.apple.social.twitter",
  SinaWeibo: "com.apple.social.sinaweibo",
  TencentWeibo: "com.apple.social.tencentweibo",
  LinkedIn: "com.apple.social.linkedin",
} as const;
const KNOWN_SERVICES: ReadonlySet<string> = new Set(Object.values(SERVICE_TYPES));
export const SocialSymbols: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(SERVICE_TYPES).map(([name, value]) => [`_SLServiceType${name}`, value]),
);

/**
 * Social on a device with no accounts: no service is available, a composer shown for a known
 * service is cancelled, and requests fail for want of an account.
 */
export function installSocial(host: ServiceHost): void {
  const services = new Map<number, number>();
  installComposer(host, COMPOSER, async (self) => {
    const type = services.get(self) ?? 0;
    services.delete(self);
    if (type) await host.release(type);
  });
  const known = (service: number): boolean =>
    Boolean(service) && KNOWN_SERVICES.has(host.text(service));
  host.method(COMPOSER, true, "isAvailableForServiceType:", () => 0);
  host.method(COMPOSER, true, "composeViewControllerForServiceType:", async (_self, args) => {
    const service = args(Argument.First);
    if (!known(service)) return 0;
    const composer = pointerResult(await host.send(host.alloc(host.classNamed(COMPOSER)), "init"));
    services.set(composer, host.retain(service));
    return host.autorelease(composer);
  });
  host.method(COMPOSER, false, "serviceType", (self) => services.get(self) ?? 0);
  const requests = installRequest(host, REQUEST);
  host.method(
    REQUEST,
    true,
    "requestForServiceType:requestMethod:URL:parameters:",
    async (_self, args) => {
      const request = pointerResult(await host.send(host.alloc(host.classNamed(REQUEST)), "init"));
      requests.set(request, "requestMethod", args(Argument.Second));
      await requests.hold(request, "URL", args(Argument.Third));
      await requests.hold(request, "parameters", args(Argument.Fourth));
      return host.autorelease(request);
    },
  );
  host.method(REQUEST, false, "preparedURLRequest", () => 0);
  host.method(REQUEST, false, "addMultipartData:withName:type:filename:", () => undefined);
}
