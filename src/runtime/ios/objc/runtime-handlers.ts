import type { ObjcCore } from "./core";
import type { GuestArguments } from "./host";
import type { GuestFunctions } from "./runtime-functions";

/** The handler hooks objc4 lets a program install, and the failures it reports without one. */
export function runtimeHandlerFunctions({ guest }: ObjcCore): GuestFunctions {
  let mutationHandler = 0;
  return {
    _objc_setEnumerationMutationHandler: (a: GuestArguments) => {
      mutationHandler = a(0);
    },
    _objc_enumerationMutation: (a: GuestArguments) => {
      if (!mutationHandler) throw new Error("Collection mutated during guest fast enumeration");
      return guest.callGuest(mutationHandler, [a(0)]);
    },
    // Forwarding is resolved by the host dispatcher, so the compiled-in handler is never consulted.
    _objc_setForwardHandler: () => {},
    _objc_terminate: () => {
      throw new Error("Guest called objc_terminate");
    },
  };
}
