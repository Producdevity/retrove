import type { ObjectCoding, PropertyKind } from "./object-coding";

/** The properties of a class by kind, each a list of getter names. */
export type PropertyLists = Partial<Readonly<Record<PropertyKind, string>>>;
const KINDS: readonly PropertyKind[] = ["object", "integer", "long", "flag", "float", "double"];
const GETTER_PREFIX = /^is(?=[A-Z])/u;

function setterFor(getter: string): string {
  const name = getter.replace(GETTER_PREFIX, "");
  return `set${name.slice(0, 1).toUpperCase()}${name.slice(1)}:`;
}
/** Coding for a class whose state is what its getters return and its setters take. */
export function propertyCoding(
  lists: PropertyLists,
  initialize: ObjectCoding["decode"] = async (self, { host }) =>
    Number(await host.send(self, "init")),
): ObjectCoding {
  const properties = KINDS.flatMap((kind) =>
    (lists[kind] ?? "")
      .split(/\s+/u)
      .filter(Boolean)
      .map((getter) => ({ kind, getter })),
  );
  return {
    async encode(self, writer) {
      for (const { kind, getter } of properties) await writer.property(self, getter, kind);
    },
    async decode(self, reader) {
      const object = await initialize(self, reader);
      for (const { kind, getter } of properties)
        if (object && (await reader.has(getter)))
          await reader.host.send(object, setterFor(getter), await reader.words(kind, getter));
      return object;
    },
  };
}
