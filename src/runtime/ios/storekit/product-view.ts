import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { endWhenShown, replyLater, type ServiceHost } from "../services/host";
import { STORE_ERROR_DOMAIN, StoreClass, StoreError } from "./constants";

const PARENT = "UIViewController";

/** The App Store product page: it cannot load a product here, and closes as soon as it shows. */
export function installProductView(host: ServiceHost): void {
  host.hostClass(StoreClass.ProductView, PARENT);
  const values = installInstanceValues(
    host,
    StoreClass.ProductView,
    { words: { delegate: 0 } },
    (self) => host.deallocAs(PARENT, self),
  );
  host.method(
    StoreClass.ProductView,
    false,
    "loadProductWithParameters:completionBlock:",
    (_self, args) =>
      replyLater(host, args(Argument.Second), () => [
        0,
        host.error(StoreError.Unknown, STORE_ERROR_DOMAIN),
      ]),
  );
  endWhenShown(
    host,
    StoreClass.ProductView,
    (self) => values.get(self, "delegate"),
    "productViewControllerDidFinish:",
  );
}

/** SKDownload: hosted content is never delivered, so no download exists. */
export function installDownloads(host: ServiceHost): void {
  host.hostClass(StoreClass.Download, "NSObject");
  for (const name of [
    "contentIdentifier",
    "contentLength",
    "contentURL",
    "contentVersion",
    "downloadState",
    "error",
    "progress",
    "timeRemaining",
    "transaction",
  ])
    host.method(StoreClass.Download, false, name, () => 0);
}
