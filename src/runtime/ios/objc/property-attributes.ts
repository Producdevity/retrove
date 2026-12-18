import type { GuestArguments } from "./host";
import type { GuestAccess } from "./guest-access";

const WORD = 4;
const QUOTE = '"';
/** objc_property_attribute_t is a name and a value pointer. */
export const ATTRIBUTE_BYTES = 8;
export interface PropertyAttribute {
  readonly name: string;
  readonly value: string;
}
/** Splits "T@\"NSString\",&,N,V_title" at the commas outside the quoted type name. */
export function parseAttributes(source: string): PropertyAttribute[] {
  const items: string[] = [];
  let current = "",
    quoted = false;
  for (const character of source) {
    if (character === QUOTE) quoted = !quoted;
    if (character === "," && !quoted) {
      items.push(current);
      current = "";
    } else current += character;
  }
  if (current) items.push(current);
  return items.map((item) => ({ name: item.slice(0, 1), value: item.slice(1) }));
}
export const formatAttributes = (attributes: readonly PropertyAttribute[]): string =>
  attributes.map(({ name, value }) => name + value).join(",");
/** The objc_property_attribute_t array a caller passes to class_addProperty and the like. */
export function readAttributes(
  memory: Pick<GuestAccess, "read" | "cString">,
  list: number,
  count: number,
): PropertyAttribute[] {
  return Array.from({ length: count }, (_, index) => {
    const at = list + index * ATTRIBUTE_BYTES;
    return {
      name: memory.cString(memory.read(at)),
      value: memory.read(at + WORD) ? memory.cString(memory.read(at + WORD)) : "",
    };
  });
}
interface AttributeHost {
  readonly memory: Pick<GuestAccess, "read" | "write" | "zero" | "cString">;
  readonly copyString: (value: string) => number;
}
/** property_copyAttributeList and property_copyAttributeValue. */
export function propertyAttributeImports({ memory, copyString }: AttributeHost) {
  const attributesOf = (property: number): PropertyAttribute[] =>
    property ? parseAttributes(memory.cString(memory.read(property + WORD))) : [];
  return {
    _property_copyAttributeList: (a: GuestArguments): number => {
      const attributes = attributesOf(a(0));
      if (a(1)) memory.write(a(1), attributes.length);
      if (!attributes.length) return 0;
      const list = memory.zero(attributes.length * ATTRIBUTE_BYTES);
      attributes.forEach(({ name, value }, index) => {
        memory.write(list + index * ATTRIBUTE_BYTES, copyString(name));
        memory.write(list + index * ATTRIBUTE_BYTES + WORD, copyString(value));
      });
      return list;
    },
    _property_copyAttributeValue: (a: GuestArguments): number => {
      const wanted = a(1) ? memory.cString(a(1)) : "";
      const match = attributesOf(a(0)).find((attribute) => attribute.name === wanted);
      return match ? copyString(match.value) : 0;
    },
  };
}
