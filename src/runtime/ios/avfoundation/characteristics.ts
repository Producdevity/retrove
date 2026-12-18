import { AvError, AV_ERROR_DOMAIN, CHARACTERISTIC_MEDIA_TYPES, KeyStatus } from "./constants";
import type { AvHost } from "./host";

/** Whether tracks of `mediaType` carry the media `characteristic`. */
export function hasCharacteristic(mediaType: string, characteristic: string): boolean {
  return CHARACTERISTIC_MEDIA_TYPES[characteristic] === mediaType;
}

/** The status of an already loaded value: loaded for a known key, otherwise failed with an error. */
export function valueStatus(
  host: Pick<AvHost, "text" | "error" | "write">,
  keys: readonly string[],
  key: number,
  errorSlot: number,
): number {
  if (keys.includes(host.text(key))) return KeyStatus.Loaded;
  if (errorSlot) host.write(errorSlot, host.error(AvError.Unknown, AV_ERROR_DOMAIN));
  return KeyStatus.Failed;
}
