import { GuestLandingPad } from "../../cxx/landing-pad";
import type { ExceptionName } from "../foundation/exceptions";
import type { ObjcCore } from "./core";
import type { HostResult } from "./host";

const HEX = 16;
export const isLandingPad = (result: unknown): result is GuestLandingPad =>
  result instanceof GuestLandingPad;
export type ExceptionKind = (typeof ExceptionName)[keyof typeof ExceptionName];
/** Raises an NSException from host code; the result must be returned to unwind the guest. */
export function exceptionRaiser({ registry, messenger, strings }: ObjcCore) {
  return (name: ExceptionKind, reason: string): Promise<HostResult> =>
    messenger.send(registry.names.get("NSException") ?? 0, "raise:format:", [
      strings.string(name),
      strings.string("%@"),
      strings.string(reason),
    ]);
}
/** "[<Class 0xaddress> selector]" as Foundation writes a receiver in exception reasons. */
export async function receiverText(
  core: ObjcCore,
  self: number,
  selector: string,
): Promise<string> {
  const cls = await core.messenger.send(self, "class");
  const name = typeof cls === "number" && cls ? core.registry.record(cls).name : "NSObject";
  return `[<${name} 0x${self.toString(HEX)}> ${selector}]`;
}
/** "<Class: 0xaddress>" as -description of a plain object reads. */
export function objectText(core: ObjcCore, self: number): string {
  return `<${core.registry.record(core.memory.read(self)).name}: 0x${self.toString(HEX)}>`;
}
