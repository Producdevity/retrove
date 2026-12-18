import type { PropertyRecord, PropertyValue } from "../../../formats/image/property-values";

/** A property-list value as ImageIO reports it, or undefined for types it has no use for. */
export function propertyValue(value: unknown): PropertyValue | undefined {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    return value;
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    return items.flatMap((item) => propertyValue(item) ?? []);
  }
  if (typeof value === "object" && value !== null && !(value instanceof Uint8Array)) {
    return record(Object.entries(value));
  }
  return undefined;
}
export function record(entries: Iterable<readonly [string, unknown]>): PropertyRecord {
  const result: PropertyRecord = {};
  for (const [key, value] of entries) {
    const converted = propertyValue(value);
    if (converted !== undefined) result[key] = converted;
  }
  return result;
}
export const asNumber = (value: PropertyValue | undefined): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const isRecord = (value: PropertyValue | undefined): value is PropertyRecord =>
  typeof value === "object" && !Array.isArray(value);
export const asRecord = (value: PropertyValue | undefined): PropertyRecord | undefined =>
  isRecord(value) ? value : undefined;
/** True for a CFBoolean or a non-zero number. */
export const asFlag = (value: unknown): boolean =>
  typeof value === "boolean" ? value : typeof value === "number" && value !== 0;
