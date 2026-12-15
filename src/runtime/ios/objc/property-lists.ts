import type { GuestArguments } from "./host";
import { ClassField } from "./class-registry";
import { guestArray, type RuntimeMethodsHost } from "./runtime-methods";

const ProtocolField = { Adopted: 8, Properties: 28 } as const;
const READ_ONLY_PROPERTIES = 36;
const DATA_FLAGS = 3;
const WORD = 4;
const MAX_ENTRIES = 65_536;
/** property_list_t: entsize and count, then a name and an attributes string per property. */
const PropertyList = { Count: 4, First: 8, Entry: 8 } as const;
const Property = { Name: 0, Attributes: 4 } as const;
const Argument = { Target: 0, Name: 1, Count: 1, Required: 2, Instance: 3 } as const;
type PropertyHost = Pick<RuntimeMethodsHost, "read" | "write" | "allocate" | "cString">;
type Imports = Record<string, (args: GuestArguments) => number>;

/** objc_property_t reflection over the property lists the compiler emitted. */
export function propertyListImports(host: PropertyHost): Imports {
  const { read } = host;
  const counted = (pointer: number): number => {
    const count = read(pointer);
    if (count > MAX_ENTRIES) throw new Error("Invalid Objective-C property or protocol list.");
    return count;
  };
  const properties = (list: number): number[] =>
    list
      ? Array.from(
          { length: counted(list + PropertyList.Count) },
          (_, index) => list + PropertyList.First + index * PropertyList.Entry,
        )
      : [];
  const adopted = (protocol: number): number[] => {
    const list = protocol ? read(protocol + ProtocolField.Adopted) : 0;
    return list
      ? Array.from({ length: counted(list) }, (_, index) => read(list + WORD + index * WORD))
      : [];
  };
  const ofProtocol = (protocol: number): number[] =>
    protocol ? properties(read(protocol + ProtocolField.Properties)) : [];
  const ofClass = (klass: number): number[] => {
    const readOnly = klass ? read(klass + ClassField.Data) & ~DATA_FLAGS : 0;
    return readOnly ? properties(read(readOnly + READ_ONLY_PROPERTIES)) : [];
  };
  const named = (list: readonly number[], name: string): number =>
    list.find((property) => host.cString(read(property + Property.Name)) === name) ?? 0;
  const inProtocol = (protocol: number, name: string, seen = new Set<number>()): number => {
    if (!protocol || seen.has(protocol)) return 0;
    seen.add(protocol);
    const own = named(ofProtocol(protocol), name);
    if (own) return own;
    for (const parent of adopted(protocol)) {
      const inherited = inProtocol(parent, name, seen);
      if (inherited) return inherited;
    }
    return 0;
  };
  return {
    _property_getName: (args) =>
      args(Argument.Target) ? read(args(Argument.Target) + Property.Name) : 0,
    _property_getAttributes: (args) =>
      args(Argument.Target) ? read(args(Argument.Target) + Property.Attributes) : 0,
    _protocol_copyPropertyList: (args) =>
      guestArray(host, ofProtocol(args(Argument.Target)), args(Argument.Count)),
    _protocol_copyProtocolList: (args) =>
      guestArray(host, adopted(args(Argument.Target)), args(Argument.Count)),
    // Every protocol property is a required instance property in this runtime.
    _protocol_getProperty: (args) =>
      args(Argument.Required) && args(Argument.Instance)
        ? inProtocol(args(Argument.Target), host.cString(args(Argument.Name)))
        : 0,
    _class_copyPropertyList: (args) =>
      guestArray(host, ofClass(args(Argument.Target)), args(Argument.Count)),
    _class_getProperty: (args) => {
      const name = args(Argument.Name) ? host.cString(args(Argument.Name)) : "";
      for (let klass = args(0); klass && name; klass = read(klass + ClassField.Superclass)) {
        const property = named(ofClass(klass), name);
        if (property) return property;
      }
      return 0;
    },
  };
}
