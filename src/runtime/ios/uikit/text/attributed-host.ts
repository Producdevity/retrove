import type { Implementation } from "../../objc/registrars";
import type { UIKitHost } from "../host";
import type { LinkedTextHost } from "./linked-string";

/** What attributed strings need besides the plain UIKit host. */
export interface AttributedHost extends LinkedTextHost {
  lookup(classPointer: number, selector: string): Implementation;
  callBlock(block: number, args: number[]): Promise<unknown>;
  /** Lends `count` zeroed guest words to `use`. */
  withWords<T>(count: number, use: (address: number) => Promise<T>): Promise<T>;
  /** A class by its name, loading the framework that has it, or 0. */
  loadClass(name: string): number | Promise<number>;
}
/** Whether the class of an object has its own version of a host method. */
export function overridden(
  host: Pick<AttributedHost, "lookup"> & Pick<UIKitHost, "read">,
  self: number,
  selector: string,
): boolean {
  return typeof host.lookup(host.read(self), selector) === "number";
}
