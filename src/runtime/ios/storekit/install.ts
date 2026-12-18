import type { ServiceHost } from "../services/host";
import { installPaymentQueue } from "./payment-queue";
import { installPayments } from "./payments";
import { installDownloads, installProductView } from "./product-view";
import { installStoreRequests } from "./requests";

/** StoreKit as on a device where purchases are turned off. */
export function installStoreKit(host: ServiceHost): void {
  installPayments(host);
  installStoreRequests(host);
  installPaymentQueue(host);
  installProductView(host);
  installDownloads(host);
}
