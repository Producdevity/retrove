import type { PlistValue } from "../../../formats/plist/index";
import { Key } from "../constants";
import { invalid, type CdHost } from "../host";
import type { Metadata } from "./creation";

/** Metadata the store writes itself and an app's dictionary may leave out. */
const KEPT = [
  Key.FrameworkVersion,
  Key.VersionHashes,
  Key.VersionHashesVersion,
  Key.VersionIdentifiers,
  Key.StoreType,
  Key.AutoVacuum,
] as const;

const isValues = (value: unknown): value is Record<string, PlistValue> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** An autoreleased dictionary of a store's metadata. */
export function metadataDictionary(host: CdHost, metadata: Metadata): number {
  return host.dictionary(
    Object.entries({ ...metadata.values, [Key.StoreUuid]: metadata.uuid }).map(
      ([key, value]) => [key, host.property(value)] as const,
    ),
  );
}
/** Metadata as an app sets it, with what the store itself needs carried over. */
export function metadataFrom(host: CdHost, dictionary: number, current: Metadata): Metadata {
  const values = host.ctx.h.plist(dictionary);
  if (!isValues(values)) throw invalid("Store metadata must be a dictionary of property lists");
  const { [Key.StoreUuid]: uuid, ...rest } = values;
  const kept = Object.fromEntries(
    KEPT.flatMap((key) => {
      const value = current.values[key];
      return value === undefined ? [] : [[key, value] as const];
    }),
  );
  return { uuid: typeof uuid === "string" ? uuid : current.uuid, values: { ...kept, ...rest } };
}
