import type { Face } from "../../graphics/core-text/faces";
import { FontTrait } from "../../graphics/core-text/faces";

/** The attributes of a font descriptor that choose a face. */
export const FaceKey = {
  Name: "NSFontNameAttribute",
  Family: "NSFontFamilyAttribute",
  Face: "NSFontFaceAttribute",
  Visible: "NSFontVisibleNameAttribute",
  Traits: "NSCTFontTraitsAttribute",
} as const;
export interface WantedFace {
  readonly name?: string | undefined;
  readonly family?: string | undefined;
  readonly face?: string | undefined;
  readonly visible?: string | undefined;
  /** Symbolic traits that a face must have. */
  readonly traits?: number | undefined;
}
type NamedFace = Pick<Face, "postScript" | "family" | "fullName" | "traits">;
const STYLE_TRAITS = FontTrait.Bold | FontTrait.Italic;
const REGULAR = "Regular";

/** The name of a face within its family, such as Bold Oblique. */
export function styleName({ family, fullName }: NamedFace): string {
  const inFamily = fullName.toLowerCase().startsWith(family.toLowerCase());
  return (inFamily && fullName.slice(family.length).trim()) || REGULAR;
}
/**
 * The faces that fit what is wanted. An attribute no face has is passed over, unless its key is
 * mandatory; the faces that have exactly the wanted style come first.
 */
export function matchFaces<T extends NamedFace>(
  faces: readonly T[],
  wanted: WantedFace,
  mandatory: ReadonlySet<string>,
): readonly T[] {
  const same = (first: string, second: string) => first.toLowerCase() === second.toLowerCase();
  const { name, family, face, visible, traits } = wanted;
  const tests: Array<readonly [string, ((each: T) => boolean) | undefined | false | ""]> = [
    [FaceKey.Name, name && ((each) => same(each.postScript, name))],
    [FaceKey.Family, family && ((each) => same(each.family, family))],
    [FaceKey.Visible, visible && ((each) => same(each.fullName, visible))],
    [FaceKey.Face, face && ((each) => same(styleName(each), face))],
    [FaceKey.Traits, traits ? (each) => (each.traits & traits) === traits : undefined],
  ];
  let left = faces,
    matched = false;
  for (const [key, test] of tests) {
    if (!test) continue;
    const fitting = left.filter(test);
    if (!fitting.length && mandatory.has(key)) return [];
    if (!fitting.length) continue;
    left = fitting;
    matched = true;
  }
  if (!matched && tests.some(([, test]) => test)) return [];
  const style = (traits ?? 0) & STYLE_TRAITS;
  const exact = (each: T) => Number((each.traits & STYLE_TRAITS) !== style);
  return left.toSorted((first, second) => exact(first) - exact(second));
}
