import { Option } from "../constants";
import type { CdHost } from "../host";

export interface StoreOptions {
  readonly readOnly: boolean;
  readonly migrates: boolean;
  readonly infers: boolean;
  readonly ignoresVersion: boolean;
}
/** What the options an app opens a store with mean to Core Data. */
export async function storeOptions(host: CdHost, options: number): Promise<StoreOptions> {
  const set = new Set<string>();
  for (const [key, value] of options ? host.entries(options) : [])
    if (host.responds(value, "boolValue") && (await host.truth(value, "boolValue")))
      set.add(host.text(key));
  return {
    readOnly: set.has(Option.ReadOnly),
    migrates: set.has(Option.Migrate),
    infers: set.has(Option.Infer),
    ignoresVersion: set.has(Option.IgnoreVersion),
  };
}
