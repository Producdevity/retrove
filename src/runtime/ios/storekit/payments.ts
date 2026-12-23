import { Argument } from "../objc/host";
import { pointerResult } from "../objc/runtime-types";
import type { ServiceHost } from "../services/host";
import { StoreClass } from "./constants";
import { swapHeld } from "../objc/swap-held";

const DEFAULT_QUANTITY = 1;
interface Payment {
  identifier: string | undefined;
  quantity: number;
  /** Copies the payment owns. */
  applicationUsername: number;
  requestData: number;
}

/** SKPayment and SKMutablePayment: the product, quantity and the values an app attaches. */
export function installPayments(host: ServiceHost): void {
  host.hostClass(StoreClass.Payment, "NSObject");
  host.hostClass(StoreClass.MutablePayment, StoreClass.Payment);
  const payments = new Map<number, Payment>();
  const state = (self: number): Payment => {
    let payment = payments.get(self);
    if (!payment) {
      payment = {
        identifier: undefined,
        quantity: DEFAULT_QUANTITY,
        applicationUsername: 0,
        requestData: 0,
      };
      payments.set(self, payment);
    }
    return payment;
  };
  const make = (klass: number, identifier: number) => {
    const self = host.alloc(klass);
    if (identifier) state(self).identifier = host.text(identifier);
    return host.autorelease(self);
  };
  host.method(StoreClass.Payment, true, "paymentWithProductIdentifier:", (self, args) =>
    make(self, args(Argument.First)),
  );
  host.method(StoreClass.Payment, true, "paymentWithProduct:", async (self, args) => {
    const product = args(Argument.First);
    return make(self, product ? pointerResult(await host.send(product, "productIdentifier")) : 0);
  });
  host.method(StoreClass.Payment, false, "productIdentifier", (self) => {
    const { identifier } = state(self);
    return identifier === undefined ? 0 : host.string(identifier);
  });
  host.method(StoreClass.Payment, false, "quantity", (self) => state(self).quantity);
  host.method(
    StoreClass.Payment,
    false,
    "applicationUsername",
    (self) => state(self).applicationUsername,
  );
  host.method(StoreClass.Payment, false, "requestData", (self) => state(self).requestData);
  host.method(StoreClass.MutablePayment, false, "setQuantity:", (self, args) => {
    state(self).quantity = args(Argument.First);
  });
  host.method(StoreClass.MutablePayment, false, "setProductIdentifier:", (self, args) => {
    const identifier = args(Argument.First);
    state(self).identifier = identifier ? host.text(identifier) : undefined;
  });
  for (const [setter, key] of [
    ["setApplicationUsername:", "applicationUsername"],
    ["setRequestData:", "requestData"],
  ] as const)
    host.method(StoreClass.MutablePayment, false, setter, async (self, args) => {
      const value = args(Argument.First),
        copy = value ? pointerResult(await host.send(value, "copy")) : 0;
      await swapHeld(state(self), key, copy, (old) => host.release(old));
    });
  host.method(StoreClass.Payment, false, "dealloc", async (self) => {
    const payment = payments.get(self);
    payments.delete(self);
    if (payment?.applicationUsername) await host.release(payment.applicationUsername);
    if (payment?.requestData) await host.release(payment.requestData);
    host.destroy(self);
  });
}
