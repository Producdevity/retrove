// The guest has no routed BSD network interface; a browser's own network remains independent.
import type { GuestImport } from "../libc/guest-imports";
import { reachabilityFunctions, type ReachabilityHost } from "./reachability";
import { captiveNetworkFunctions } from "./system-configuration";

export type { ReachabilityHost } from "./reachability";

export function cfNetwork(host: ReachabilityHost): Record<string, GuestImport> {
  host.hostClass("SCNetworkReachability", "NSObject");
  return { ...reachabilityFunctions(host), ...captiveNetworkFunctions() };
}
