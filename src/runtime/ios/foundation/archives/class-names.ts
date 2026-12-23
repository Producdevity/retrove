/** Classes that Foundation archives under the name of a private subclass. */
const ARCHIVED_AS: ReadonlyMap<string, string> = new Map([
  ["NSDecimalNumber", "NSDecimalNumberPlaceholder"],
]);
/** The class names of an archived object, from its own class up. */
export function archivedClasses(classes: readonly string[]): readonly string[] {
  const placeholder = ARCHIVED_AS.get(classes[0] ?? "");
  return placeholder === undefined ? classes : [placeholder, ...classes];
}
/** The class an object archived under such a name has. */
export const decodedClass = (name: string): string =>
  [...ARCHIVED_AS].find(([, archived]) => archived === name)?.[0] ?? name;
