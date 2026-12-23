import { GuestLandingPad } from "../../cxx/landing-pad";
import type { HostMethod, HostResult } from "./host";

/** Raises a guest-catchable exception; the result must be returned from the host method. */
export type RaiseException = (name: string, reason: string) => Promise<HostResult>;
/** Thrown where a raise result cannot be returned directly; the method boundary raises it in the guest. */
export class GuestRaise extends Error {
  constructor(
    readonly exception: string,
    readonly reason: string,
  ) {
    super(`${exception}: ${reason}`);
  }
}
/** Carries an exception that the guest catches further up out of the host code in between. */
export class GuestUnwind extends Error {
  constructor(readonly landingPad: GuestLandingPad) {
    super("An Objective-C exception left the host code that sent a message.");
  }
}
/** The result of a message the host sent, unless the message ended in a guest `@catch`. */
export function returned(result: HostResult): HostResult {
  if (result instanceof GuestLandingPad) throw new GuestUnwind(result);
  return result;
}
/** Turns a GuestRaise from the implementation into a guest-catchable exception. */
export function raising(implementation: HostMethod, raise: RaiseException): HostMethod {
  const convert = (error: unknown): HostResult | Promise<HostResult> => {
    if (error instanceof GuestUnwind) return error.landingPad;
    if (error instanceof GuestRaise) return raise(error.exception, error.reason);
    throw error;
  };
  return (self, args, destination) => {
    try {
      const result = implementation(self, args, destination);
      return result instanceof Promise ? result.catch(convert) : result;
    } catch (error) {
      return convert(error);
    }
  };
}
