import { doubleBits, doubleFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { FoundationHost, GuestArguments } from "../objc/host";
export const RequestClass = { Base: "NSURLRequest", Mutable: "NSMutableURLRequest" } as const;
const DEFAULT_REQUEST_TIMEOUT_SECONDS = 60;
/** One kind of state requests carry, which copies of a request share. */
export interface RequestPart {
  copy(from: number, to: number): void;
  forget(request: number): void | Promise<void>;
}
interface RequestOptions {
  cachePolicy: number;
  timeoutInterval: number;
  HTTPShouldHandleCookies: boolean;
  HTTPShouldUsePipelining: boolean;
  allowsCellularAccess: boolean;
  networkServiceType: number;
}
const defaults: Readonly<RequestOptions> = {
  cachePolicy: 0,
  timeoutInterval: DEFAULT_REQUEST_TIMEOUT_SECONDS,
  HTTPShouldHandleCookies: true,
  HTTPShouldUsePipelining: false,
  allowsCellularAccess: true,
  networkServiceType: 0,
};
interface RequestHost extends Pick<FoundationHost, "method" | "alloc" | "autorelease"> {
  setURL(pointer: number, url: number): Promise<void>;
}
function initialOptions(args: GuestArguments, extended: boolean): RequestOptions {
  return extended
    ? {
        ...defaults,
        cachePolicy: args(1),
        timeoutInterval: doubleFromBits(args(Argument.Third), args(Argument.Third + 1)),
      }
    : { ...defaults };
}
export function installRequestOptions(host: RequestHost): RequestPart {
  const options = new Map<number, RequestOptions>();
  const read = (pointer: number) => options.get(pointer) ?? defaults;
  const mutable = (pointer: number) => {
    let value = options.get(pointer);
    if (!value) {
      value = { ...defaults };
      options.set(pointer, value);
    }
    return value;
  };
  for (const factory of [false, true])
    for (const extended of [false, true]) {
      const selector =
        (factory ? "request" : "init") +
        "WithURL:" +
        (extended ? "cachePolicy:timeoutInterval:" : "");
      host.method(RequestClass.Base, factory, selector, async (receiver, args) => {
        const url = args(0),
          values = initialOptions(args, extended),
          self = factory ? host.alloc(receiver) : receiver;
        options.set(self, values);
        await host.setURL(self, url);
        return factory ? host.autorelease(self) : self;
      });
    }
  for (const [getter, setter] of [
    ["cachePolicy", "setCachePolicy:"],
    ["networkServiceType", "setNetworkServiceType:"],
  ] as const) {
    host.method(RequestClass.Base, false, getter, (self) => read(self)[getter]);
    host.method(RequestClass.Mutable, false, setter, (self, args) => {
      mutable(self)[getter] = args(0);
    });
  }
  host.method(RequestClass.Base, false, "timeoutInterval", (self) =>
    doubleBits(read(self).timeoutInterval),
  );
  host.method(RequestClass.Mutable, false, "setTimeoutInterval:", (self, args) => {
    mutable(self).timeoutInterval = doubleFromBits(args(0), args(1));
  });
  for (const [getter, setter] of [
    ["HTTPShouldHandleCookies", "setHTTPShouldHandleCookies:"],
    ["HTTPShouldUsePipelining", "setHTTPShouldUsePipelining:"],
    ["allowsCellularAccess", "setAllowsCellularAccess:"],
  ] as const) {
    host.method(RequestClass.Base, false, getter, (self) => Number(read(self)[getter]));
    host.method(RequestClass.Mutable, false, setter, (self, args) => {
      mutable(self)[getter] = Boolean(args(0));
    });
  }
  return {
    copy: (from, to) => {
      options.set(to, { ...read(from) });
    },
    forget: (pointer) => {
      options.delete(pointer);
    },
  };
}
