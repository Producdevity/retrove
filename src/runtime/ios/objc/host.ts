import type { GuestLandingPad } from "../../cxx/landing-pad";
import type { WaitPoll } from "../threads/thread-types";
export type GuestArguments = (index: number) => number;
/** Continue at a guest IMP with the registers the host prepared, as a tail call. */
export interface GuestJump {
  readonly jump: number;
}
/** Blocks the calling guest thread until `wait` returns a value. */
export interface HostWait {
  wait(): unknown;
}
/** Blocks the thread and then makes the call again, with r0 replaced by the value. */
export interface HostRepeat extends HostWait {
  readonly again: true;
}
/** Go on at `resume`, after `wait` if there is one, with every register as the host left it. */
export interface GuestResume {
  readonly resume: number;
  readonly wait?: WaitPoll | undefined;
}
/** A result that fills the argument registers from r0, such as a complex double. */
export class GuestWords {
  constructor(readonly words: readonly number[]) {}
}
/** Ends the calling guest thread, whatever its stack still holds. */
export interface ThreadExit {
  readonly threadExit: number;
}
export type HostResult =
  | number
  | bigint
  | void
  | GuestJump
  | HostWait
  | GuestLandingPad
  | ThreadExit;
export type HostMethod = (
  self: number,
  arguments_: GuestArguments,
  destination?: number,
) => HostResult | Promise<HostResult>;
export interface FoundationHost {
  hostClass(name: string, parent: string, instanceSize?: number): number;
  method(
    className: string,
    classMethod: boolean,
    selector: string,
    implementation: HostMethod,
  ): void;
  alloc(classPointer: number): number;
  destroy(pointer: number): void;
  retain(pointer: number): number;
  release(pointer: number): Promise<void>;
  autorelease(pointer: number): number;
  text(pointer: number): string;
  string(value: string): number;
  write(address: number, value: number): void;
}
export const Argument = { First: 0, Second: 1, Third: 2, Fourth: 3, Fifth: 4, Sixth: 5 } as const;
export const FoundationClass = {
  Object: "NSObject",
  CharacterSet: "NSCharacterSet",
  Scanner: "NSScanner",
} as const;

export function zoneCopySelector(selector: string): string | undefined {
  switch (selector) {
    case "copy":
      return "copyWithZone:";
    case "mutableCopy":
      return "mutableCopyWithZone:";
    default:
      return undefined;
  }
}

export interface StructureMethod {
  (self: number, arguments_: GuestArguments, destination: number): void | Promise<void>;
  stret: true;
}
