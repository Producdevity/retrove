import type { LinkedSymbol } from "../../cxx/library/names";
import type { ObjcCore } from "../objc/core";
import type { FoundationFrameworks } from "../objc/foundation-frameworks";
import type { GuestFunctions } from "../objc/runtime-functions";
import type { ServiceHost } from "../services/host";

/** What a framework that is loaded on demand is built on. */
export interface FrameworkHost {
  readonly core: ObjcCore;
  readonly service: ServiceHost;
  readonly foundation: FoundationFrameworks;
}
/** What it exports besides its classes. */
export interface FrameworkExports {
  readonly functions?: GuestFunctions;
  /** NSString constants by symbol. */
  readonly strings?: ReadonlyMap<string, string>;
  /** The guest address of any other data symbol. */
  readonly data?: (symbol: string) => number | undefined;
}
export type InstallFramework = (host: FrameworkHost) => FrameworkExports;
export interface FrameworkModule {
  readonly install: InstallFramework;
}
/** A framework, or a part of one, that only apps that use it download and start. */
export interface DemandedFramework {
  readonly name: string;
  readonly wants: (symbol: LinkedSymbol) => boolean;
  readonly load: () => Promise<FrameworkModule>;
}

/** NSString constants whose value is their own name, as `_Name` symbols. */
export function selfNamed(names: string): [string, string][] {
  return names
    .trim()
    .split(/\s+/u)
    .map((name) => [`_${name}`, name]);
}
