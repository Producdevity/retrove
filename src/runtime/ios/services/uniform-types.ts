import { DeclarationKey, EXPORTED_TYPE_DECLARATIONS, TagClass } from "./uniform-type-symbols";
import { UNIFORM_TYPES, type UniformType } from "./uniform-type-table";

export { TagClass, UniformTypeSymbols } from "./uniform-type-symbols";
const DYNAMIC_PREFIX = "dyn.";
const DynamicTag = { [TagClass.FilenameExtension]: "ext", [TagClass.MIMEType]: "mime" } as const;
const known = new Map(UNIFORM_TYPES.map((type) => [type.identifier.toLowerCase(), type]));
const lookup = (identifier: string): UniformType | undefined => known.get(identifier.toLowerCase());
const tagsOf = (type: UniformType, tagClass: string): readonly string[] =>
  tagClass === TagClass.MIMEType ? type.mimeTypes : type.extensions;

/** UTTypeEqual: identifiers compare without regard to case. */
export const typesEqual = (first: string, second: string): boolean =>
  first.toLowerCase() === second.toLowerCase();
/** UTTypeConformsTo: a type conforms to itself and to every type above it. */
export function conformsTo(identifier: string, parent: string): boolean {
  const pending = [identifier],
    seen = new Set<string>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (typesEqual(next, parent)) return true;
    if (seen.has(next.toLowerCase())) continue;
    seen.add(next.toLowerCase());
    pending.push(...(lookup(next)?.conformsTo ?? []));
  }
  return false;
}
function dynamicIdentifier(tagClass: string, tag: string): string {
  const kind =
    tagClass === TagClass.MIMEType
      ? DynamicTag[TagClass.MIMEType]
      : DynamicTag[TagClass.FilenameExtension];
  return `${DYNAMIC_PREFIX}${kind}.${tag.toLowerCase()}`;
}
/** UTTypeCreateAllIdentifiersForTag; a tag no type declares gets a dynamic identifier. */
export function identifiersForTag(
  tagClass: string,
  tag: string,
  conforming?: string,
): readonly string[] {
  const key = tag.toLowerCase();
  const matches = UNIFORM_TYPES.filter(
    (type) =>
      tagsOf(type, tagClass).some((candidate) => candidate.toLowerCase() === key) &&
      (conforming === undefined || conformsTo(type.identifier, conforming)),
  ).map((type) => type.identifier);
  return matches.length ? matches : [dynamicIdentifier(tagClass, key)];
}
/** UTTypeCreatePreferredIdentifierForTag. */
export function identifierForTag(tagClass: string, tag: string, conforming?: string): string {
  return identifiersForTag(tagClass, tag, conforming)[0] ?? dynamicIdentifier(tagClass, tag);
}
/** UTTypeCopyPreferredTagWithClass; undefined when the type has no tag of that class. */
export function preferredTag(identifier: string, tagClass: string): string | undefined {
  const type = lookup(identifier);
  return type && tagsOf(type, tagClass)[0];
}
/** UTTypeCopyDescription; undefined for types nothing declares. */
export const descriptionOf = (identifier: string): string | undefined =>
  lookup(identifier)?.description;
/** UTTypeCopyDeclaration as a property list; undefined for types nothing declares. */
export function declarationOf(identifier: string): Record<string, unknown> | undefined {
  const type = lookup(identifier);
  if (!type) return undefined;
  return {
    [DeclarationKey.Identifier]: type.identifier,
    [DeclarationKey.Description]: type.description,
    ...(type.conformsTo.length ? { [DeclarationKey.ConformsTo]: [...type.conformsTo] } : {}),
    [DeclarationKey.TagSpecification]: {
      ...(type.extensions.length ? { [TagClass.FilenameExtension]: [...type.extensions] } : {}),
      ...(type.mimeTypes.length ? { [TagClass.MIMEType]: [...type.mimeTypes] } : {}),
    },
  };
}

/** Whether the app's Info.plist exports the type, which makes the app bundle its declaring bundle. */
export function exportsType(info: Readonly<Record<string, unknown>>, identifier: string): boolean {
  const declarations = info[EXPORTED_TYPE_DECLARATIONS];
  if (!Array.isArray(declarations)) return false;
  return declarations.some((declaration) => {
    if (typeof declaration !== "object" || declaration === null) return false;
    const declared: unknown = Reflect.get(declaration, DeclarationKey.Identifier);
    return typeof declared === "string" && typesEqual(declared, identifier);
  });
}
