import { Argument } from "../objc/host";
import { delegateAccessors, failLater, replyLater, type ServiceHost } from "./host";

const DOMAIN = "ADErrorDomain";
/** ADErrorInventoryUnavailable: no ad is ever served. */
const AD_ERROR_INVENTORY_UNAVAILABLE = 3;
const CLASS = "ADBannerView";
const INTERSTITIAL = "ADInterstitialAd";
const CLIENT = "ADClient";
/** Exported ADBannerContentSizeIdentifier strings. */
export const AdSymbols: Readonly<Record<string, string>> = Object.fromEntries(
  ["320x50", "480x32", "Portrait", "Landscape"].map((size) => [
    `_ADBannerContentSizeIdentifier${size}`,
    `ADBannerContentSizeIdentifier${size}`,
  ]),
);

/** iAd banners that never load, so apps keep them hidden. */
export function installAdBanners(host: ServiceHost): void {
  host.hostClass(CLASS, "UIView");
  const delegates = new Map<number, number>();
  delegateAccessors(host, CLASS, delegates);
  const fail = (self: number) =>
    failLater(
      host,
      () => delegates.get(self) ?? 0,
      "bannerView:didFailToReceiveAdWithError:",
      [self],
      () => host.error(AD_ERROR_INVENTORY_UNAVAILABLE, DOMAIN),
    );
  for (const name of [
    "bannerLoaded",
    "isBannerLoaded",
    "isBannerViewActionInProgress",
    "requiredContentSizeIdentifiers",
    "currentContentSizeIdentifier",
  ])
    host.method(CLASS, false, name, () => 0);
  for (const name of [
    "setRequiredContentSizeIdentifiers:",
    "setCurrentContentSizeIdentifier:",
    "cancelBannerViewAction",
  ])
    host.method(CLASS, false, name, () => undefined);
  host.method(CLASS, false, "setDelegate:", (self, args) => {
    if (args(0)) {
      delegates.set(self, args(0));
      fail(self);
    } else delegates.delete(self);
  });
  installInterstitials(host);
  installClient(host);
}

/** The iAd client of a device with no iAd attribution: no install is ever attributed to an ad. */
function installClient(host: ServiceHost): void {
  host.hostClass(CLIENT, "NSObject");
  let shared = 0;
  host.method(CLIENT, true, "sharedClient", () => {
    shared ||= host.alloc(host.classNamed(CLIENT));
    return shared;
  });
  host.method(
    CLIENT,
    false,
    "determineAppInstallationAttributionWithCompletionHandler:",
    (_self, args) => replyLater(host, args(Argument.First), () => [0]),
  );
  host.method(CLIENT, false, "addClientToSegments:replaceExisting:", () => undefined);
}

function installInterstitials(host: ServiceHost): void {
  host.hostClass(INTERSTITIAL, "NSObject");
  const delegates = new Map<number, number>();
  delegateAccessors(host, INTERSTITIAL, delegates);
  host.method(INTERSTITIAL, false, "init", (self) => {
    failLater(
      host,
      () => delegates.get(self) ?? 0,
      "interstitialAd:didFailWithError:",
      [self],
      () => host.error(AD_ERROR_INVENTORY_UNAVAILABLE, DOMAIN),
    );
    return self;
  });
  for (const name of ["isLoaded", "isActionInProgress", "presentInView:"])
    host.method(INTERSTITIAL, false, name, () => 0);
  for (const name of ["cancelAction", "presentFromViewController:"])
    host.method(INTERSTITIAL, false, name, () => undefined);
  host.method(INTERSTITIAL, false, "dealloc", (self) => {
    delegates.delete(self);
    host.destroy(self);
  });
}
