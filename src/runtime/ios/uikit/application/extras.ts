import { doubleFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { DEFAULT_CONTENT_SIZE_CATEGORY } from "../exported-symbols";
import { supportedOrientationMask } from "../screen";
import type { UiContext } from "../touch/context";

const APPLICATION = "UIApplication";
/** UIBackgroundRefreshStatusDenied: the page cannot run in the background. */
const BACKGROUND_REFRESH_DENIED = 1;
const LEFT_TO_RIGHT = 0;
const NO_VALUE = 0;
const NO_OPS = [
  "beginReceivingRemoteControlEvents",
  "endReceivingRemoteControlEvents",
  "clearKeepAliveTimeout",
  "ignoreSnapshotOnNextApplicationLaunch",
  "setNewsstandIconImage:",
  "extendStateRestoration",
  "completeStateRestoration",
  "setProximitySensingEnabled:",
] as const;

/** UIApplication settings the page has no device behind: they report what a phone without it would. */
export function installApplicationExtras(ctx: UiContext): void {
  const { method, stored, send, collections, string } = ctx;
  for (const selector of NO_OPS) method(APPLICATION, false, selector, () => undefined);
  method(
    APPLICATION,
    true,
    "registerObjectForStateRestoration:restorationIdentifier:",
    () => undefined,
  );
  method(APPLICATION, false, "isProximitySensingEnabled", () => NO_VALUE);
  method(APPLICATION, false, "backgroundRefreshStatus", () => BACKGROUND_REFRESH_DENIED);
  method(APPLICATION, false, "setMinimumBackgroundFetchInterval:", (self, args) => {
    stored.set(
      self,
      "minimumBackgroundFetchInterval",
      doubleFromBits(args(Argument.First), args(Argument.Second)),
    );
  });
  // Files are never locked, so protected data is always available.
  method(APPLICATION, false, "isProtectedDataAvailable", () => 1);
  method(APPLICATION, false, "preferredContentSizeCategory", () =>
    string(DEFAULT_CONTENT_SIZE_CATEGORY),
  );
  method(APPLICATION, false, "userInterfaceLayoutDirection", () => LEFT_TO_RIGHT);
  // A keep-alive handler needs VoIP background mode, which a page cannot hold.
  method(APPLICATION, false, "setKeepAliveTimeout:handler:", () => NO_VALUE);
  method(APPLICATION, false, "supportedInterfaceOrientationsForWindow:", () =>
    supportedOrientationMask(ctx.ipa.info),
  );
  method(APPLICATION, false, "setScheduledLocalNotifications:", async (self, args) => {
    await send(self, "cancelAllLocalNotifications");
    const list = args(Argument.First);
    for (const notification of list ? collections.items(list) : [])
      await send(self, "scheduleLocalNotification:", [notification]);
  });
}
