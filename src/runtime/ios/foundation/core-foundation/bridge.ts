import { doubleFromBigInt, doubleWords } from "../../abi/scalars";
import type { HostResult } from "../../objc/host";
import { classPointer, type CoreFoundationHost } from "./types";

/** Helpers for CF functions that are carried out by the Foundation object they are bridged to. */
export interface Bridge {
  cls(name: string): number;
  /** The object a Foundation method returned, or 0 when it returned nothing. */
  pointer(result: HostResult): number;
  /** A +1 reference to a Foundation result, for the Create and Copy rules. */
  owned(result: HostResult): number;
  /** Sends `selector` and returns the result under the Copy rule. */
  copy(self: number, selector: string, args?: number[]): Promise<number>;
  /** An autoreleased NSDate for an absolute time. */
  date(absolute: number): Promise<number>;
  /** The absolute time of an NSDate. */
  absolute(date: number): Promise<number>;
}

export function bridge(host: CoreFoundationHost): Bridge {
  const pointer = (result: HostResult): number => (typeof result === "number" ? result : 0);
  const owned = (result: HostResult): number => {
    const value = pointer(result);
    return value ? host.retain(value) : 0;
  };
  return {
    cls: (name) => classPointer(host, name),
    pointer,
    owned,
    copy: async (self, selector, args = []) => owned(await host.send(self, selector, args)),
    date: async (absolute) =>
      pointer(
        await host.send(classPointer(host, "NSDate"), "dateWithTimeIntervalSinceReferenceDate:", [
          ...doubleWords(absolute),
        ]),
      ),
    absolute: async (date) => {
      const result = await host.send(date, "timeIntervalSinceReferenceDate");
      return typeof result === "bigint" ? doubleFromBigInt(result) : 0;
    },
  };
}
