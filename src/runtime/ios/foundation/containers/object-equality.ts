import type { HostResult } from "../../objc/host";
import type { Implementation } from "../../objc/registrars";
import type { NumericValue } from "../numbers";
import type { Equality } from "./object-index";

const IS_EQUAL = "isEqual:";
const BOOL_MASK = 0xff;
export const identityEquality: Equality = {
  key: (pointer) => `p:${pointer}`,
  equal: (stored, probe) => Promise.resolve(stored === probe),
};
export interface ObjectEqualityHost {
  isKind(pointer: number, className: string): boolean;
  text(pointer: number): string;
  numbers: ReadonlyMap<number, NumericValue>;
  lookup(classPointer: number, selector: string): Implementation;
  classOf(pointer: number): number;
  rootClass: number;
  send(self: number, selector: string, args: number[]): Promise<HostResult>;
}
export function numberKey(value: NumericValue): string {
  if (typeof value === "bigint" && !Number.isSafeInteger(Number(value))) return `n:${value}`;
  return `n:${Number(value)}`;
}
/** isEqual: and value-based keys for strings and numbers, the way object collections compare members. */
export function objectEquality(host: ObjectEqualityHost): Equality {
  const rootEqual = host.lookup(host.rootClass, IS_EQUAL);
  return {
    key: (pointer) => {
      if (host.isKind(pointer, "NSString")) return `s:${host.text(pointer)}`;
      const number = host.numbers.get(pointer);
      if (number !== undefined) return numberKey(number);
      return host.lookup(host.classOf(pointer), IS_EQUAL) === rootEqual
        ? `p:${pointer}`
        : undefined;
    },
    equal: async (stored, probe) => {
      if (stored === probe) return true;
      const result = await host.send(stored, IS_EQUAL, [probe]);
      return typeof result === "number" && (result & BOOL_MASK) !== 0;
    },
  };
}
