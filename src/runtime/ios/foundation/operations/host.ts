import type { RaiseException } from "../exceptions";
import type { FoundationHost, GuestArguments, HostResult } from "../../objc/host";
export const OperationClass = {
  Base: "NSOperation",
  Invocation: "NSInvocationOperation",
  Block: "NSBlockOperation",
  Queue: "NSOperationQueue",
} as const;
export interface OperationHost extends FoundationHost {
  send(self: number, selector: string, args?: number[]): Promise<HostResult>;
  isKind(self: number, className: string): boolean;
  selector(pointer: number): string;
  returnType(self: number, selector: string): string;
  /** What an invoked NSInvocation returned: an object, other values as NSValue; undefined for void. */
  invocationResult(invocation: number): Promise<number | undefined>;
  raise: RaiseException;
  /** Copies, releases and calls guest blocks that take no arguments. */
  blocks: {
    copy(block: number): Promise<number>;
    release(block: number): Promise<void>;
    call(block: number): Promise<unknown>;
  };
  array(items: number[]): number;
  items(pointer: number): number[];
  /** The thread running now; 1 is the main one. */
  currentThread(): number;
  worker(operation: number, task: () => Promise<void>, exited: () => Promise<void>): void;
  waitMethod(
    className: string,
    selector: string,
    method: (self: number, args: GuestArguments) => Promise<{ wait(): number | undefined }>,
  ): void;
}
export function pointer(value: HostResult): number {
  if (typeof value !== "number") throw new Error("Expected an Objective-C object result.");
  return value;
}
