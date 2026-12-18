import { encodeXmlPlist } from "../../formats/plist/xml-writer";
import { Argument, type FoundationHost } from "../objc/host";
import { encodeBinaryPlist } from "./archives/plist-writer";
import { PropertyMutability, dictionaryValue } from "./property-lists";
const SERIALIZATION_CLASS = "NSPropertyListSerialization";
const ERROR_ARGUMENT = 3;
export const PropertyListFormat = { OpenStep: 1, XML: 100, Binary: 200 } as const;
const BINARY_PREFIX = new TextEncoder().encode("bplist00");
const INVALID_PLIST = 3840;
const WRITE_INVALID_ERROR = 3852;
interface SerializationHost extends Pick<
  FoundationHost,
  "hostClass" | "method" | "string" | "retain" | "write"
> {
  bytes(pointer: number): Uint8Array;
  parse(bytes: Uint8Array): unknown;
  property(value: unknown, mutability?: number): number;
  /** The property list an object holds; throws when it holds anything else. */
  plist(pointer: number): unknown;
  error(code: number, domain: string): number;
}
const ERROR_DOMAIN = "NSCocoaErrorDomain";

/** Whether the tree holds only types a property list of the format can store. */
export function validPropertyList(value: unknown, format: number): boolean {
  if (format !== PropertyListFormat.XML && format !== PropertyListFormat.Binary) return false;
  const walk = (item: unknown): boolean => {
    if (typeof item === "string" || typeof item === "boolean" || typeof item === "bigint")
      return true;
    if (typeof item === "number") return true;
    if (item instanceof Date || item instanceof Uint8Array) return true;
    if (Array.isArray(item)) return item.every(walk);
    return dictionaryValue(item) && Object.values(item).every(walk);
  };
  return walk(value);
}
/** Encodes the object's property list, throwing for unsupported content or formats. */
function serialized(host: SerializationHost, pointer: number, format: number): Uint8Array {
  const value = host.plist(pointer);
  if (!validPropertyList(value, format)) throw new Error("Property list invalid for format.");
  return format === PropertyListFormat.Binary ? encodeBinaryPlist(value) : encodeXmlPlist(value);
}
function installWriters(host: SerializationHost): void {
  host.method(
    SERIALIZATION_CLASS,
    true,
    "dataWithPropertyList:format:options:error:",
    (_, args) => {
      try {
        return host.property(serialized(host, args(Argument.First), args(Argument.Second)));
      } catch {
        if (args(ERROR_ARGUMENT))
          host.write(args(ERROR_ARGUMENT), host.error(WRITE_INVALID_ERROR, ERROR_DOMAIN));
        return 0;
      }
    },
  );
  host.method(
    SERIALIZATION_CLASS,
    true,
    "dataFromPropertyList:format:errorDescription:",
    (_, args) => {
      try {
        return host.property(serialized(host, args(Argument.First), args(Argument.Second)));
      } catch (error) {
        if (args(Argument.Third))
          host.write(
            args(Argument.Third),
            host.retain(
              host.string(error instanceof Error ? error.message : "Invalid property list."),
            ),
          );
        return 0;
      }
    },
  );
  host.method(SERIALIZATION_CLASS, true, "propertyList:isValidForFormat:", (_, args) => {
    try {
      return Number(validPropertyList(host.plist(args(Argument.First)), args(Argument.Second)));
    } catch {
      return 0;
    }
  });
}
export function installPropertyListSerialization(host: SerializationHost): void {
  host.hostClass(SERIALIZATION_CLASS, "NSObject");
  installWriters(host);
  for (const [selector, legacy] of [
    ["propertyListFromData:mutabilityOption:format:errorDescription:", true],
    ["propertyListWithData:options:format:error:", false],
  ] as const)
    host.method(SERIALIZATION_CLASS, true, selector, (_, args) => {
      try {
        const bytes = host.bytes(args(Argument.First));
        const options = args(Argument.Second);
        if (!Object.values(PropertyMutability).some((value) => value === options))
          throw new Error("Invalid property list mutability option.");
        const parsed = host.parse(bytes);
        const value = host.property(parsed, options);
        if (args(Argument.Third))
          host.write(
            args(Argument.Third),
            BINARY_PREFIX.every((byte, index) => bytes[index] === byte)
              ? PropertyListFormat.Binary
              : PropertyListFormat.XML,
          );
        return value;
      } catch (error) {
        if (args(ERROR_ARGUMENT))
          host.write(
            args(ERROR_ARGUMENT),
            legacy
              ? host.retain(
                  host.string(error instanceof Error ? error.message : "Invalid property list."),
                )
              : host.error(INVALID_PLIST, ERROR_DOMAIN),
          );
        return 0;
      }
    });
}
