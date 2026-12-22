/** Plain values that an archive holds as text. */
export type Fields = Readonly<Record<string, unknown>>;

/** What a decoded object lacks unless this runtime wrote it. */
export const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Copies an object's own values, apart from those named. */
export function saveFields(source: object, without: ReadonlySet<string>): Fields {
  return Object.fromEntries(
    Object.entries(source).filter(([key, value]) => !without.has(key) && value !== undefined),
  );
}
const alike = (saved: unknown, current: unknown) =>
  current === undefined ||
  (typeof saved === typeof current && Array.isArray(saved) === Array.isArray(current));
/** Sets the values an object already has fields for, when they are of the same type. */
export function restoreFields(target: object, saved: Fields, without: ReadonlySet<string>): void {
  for (const [key, current] of Object.entries(target)) {
    const value = saved[key];
    if (value === undefined || without.has(key) || !alike(value, current)) continue;
    Object.assign(target, { [key]: structuredClone(value) });
  }
}
