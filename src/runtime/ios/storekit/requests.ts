import { Argument } from "../objc/host";
import { installInstanceValues, type InstanceValues } from "../objc/instance-values";
import { pointerResult } from "../objc/runtime-types";
import { delegateAccessors, failLater, type ServiceHost } from "../services/host";
import { STORE_ERROR_DOMAIN, StoreClass, StoreError } from "./constants";

/**
 * Store requests as on a device whose store has no products to offer: a products request
 * finishes with every identifier invalid, and a receipt refresh cannot reach the store.
 */
export function installStoreRequests(host: ServiceHost): void {
  const responses = installProducts(host);
  host.hostClass(StoreClass.Request, "NSObject");
  host.hostClass(StoreClass.ProductsRequest, StoreClass.Request);
  host.hostClass(StoreClass.ReceiptRefreshRequest, StoreClass.Request);
  const delegates = new Map<number, number>();
  delegateAccessors(host, StoreClass.Request, delegates);
  const fail = (self: number) =>
    failLater(
      host,
      () => delegates.get(self) ?? 0,
      "request:didFailWithError:",
      [self],
      () => host.error(StoreError.Unknown, STORE_ERROR_DOMAIN),
    );
  host.method(StoreClass.Request, false, "start", fail);
  host.method(StoreClass.Request, false, "cancel", (self) => {
    delegates.delete(self);
  });
  host.method(StoreClass.Request, false, "dealloc", (self) => {
    delegates.delete(self);
    host.destroy(self);
  });
  installProductsRequest(host, delegates, responses);
  installReceiptRefresh(host, fail);
}

/** Store results. No product exists, so only an app's own instances hold values. */
function installProducts(host: ServiceHost): InstanceValues {
  host.hostClass(StoreClass.Product, "NSObject");
  for (const getter of [
    "productIdentifier",
    "localizedTitle",
    "localizedDescription",
    "price",
    "priceLocale",
    "contentVersion",
    "downloadContentLengths",
    "downloadContentVersion",
    "isDownloadable",
  ])
    host.method(StoreClass.Product, false, getter, () => 0);
  host.hostClass(StoreClass.ProductsResponse, "NSObject");
  return installInstanceValues(host, StoreClass.ProductsResponse, {
    objects: ["products", "invalidProductIdentifiers"],
  });
}

function installProductsRequest(
  host: ServiceHost,
  delegates: Map<number, number>,
  responses: InstanceValues,
): void {
  const identifiers = new Map<number, number>();
  host.method(
    StoreClass.ProductsRequest,
    false,
    "initWithProductIdentifiers:",
    async (self, args) => {
      const set = args(Argument.First);
      const copy = set ? pointerResult(await host.send(set, "copy")) : 0;
      const old = identifiers.get(self);
      identifiers.set(self, copy);
      if (old) await host.release(old);
      return self;
    },
  );
  host.method(StoreClass.ProductsRequest, false, "start", async (self) => {
    const response = host.alloc(host.classNamed(StoreClass.ProductsResponse));
    const set = identifiers.get(self);
    const invalid = set ? pointerResult(await host.send(set, "allObjects")) : host.array([]);
    await responses.hold(response, "products", host.array([]));
    await responses.hold(response, "invalidProductIdentifiers", invalid);
    host.later(async () => {
      const notify = async (selector: string, args: number[]) => {
        const delegate = delegates.get(self);
        if (delegate) await host.send(delegate, selector, args, true);
      };
      try {
        await notify("productsRequest:didReceiveResponse:", [self, response]);
      } finally {
        await host.release(response);
      }
      await notify("requestDidFinish:", [self]);
    });
  });
  host.method(StoreClass.ProductsRequest, false, "dealloc", async (self) => {
    const set = identifiers.get(self);
    identifiers.delete(self);
    if (set) await host.release(set);
    await host.deallocAs(StoreClass.Request, self);
  });
}

function installReceiptRefresh(host: ServiceHost, fail: (self: number) => void): void {
  const values = installInstanceValues(host, StoreClass.ReceiptRefreshRequest, {}, (self) =>
    host.deallocAs(StoreClass.Request, self),
  );
  host.method(
    StoreClass.ReceiptRefreshRequest,
    false,
    "initWithReceiptProperties:",
    async (self, args) => {
      const properties = args(Argument.First);
      const copy = properties ? pointerResult(await host.send(properties, "copy")) : 0;
      await values.hold(self, "receiptProperties", copy);
      if (copy) await host.release(copy);
      return self;
    },
  );
  host.method(StoreClass.ReceiptRefreshRequest, false, "receiptProperties", (self) =>
    values.get(self, "receiptProperties"),
  );
  host.method(StoreClass.ReceiptRefreshRequest, false, "start", fail);
}
