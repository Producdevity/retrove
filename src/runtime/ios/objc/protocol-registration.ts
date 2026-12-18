import { grownList } from "./class-builders";
import { ClassField, type ClassRegistry } from "./class-registry";
import type { GuestAccess } from "./guest-access";
import type { GuestArguments } from "./host";
import type { Protocols } from "./invocation-calls";
import { ATTRIBUTE_BYTES, formatAttributes, readAttributes } from "./property-attributes";
import { guestArray } from "./runtime-methods";

const WORD = 4;
const DATA_FLAGS = 3;
const CLASS_PROTOCOLS = 24;
const PROTOCOL_BYTES = 44;
const PROTOCOL_SIZE_OFFSET = 32;
const PROTOCOL_SIZE = 32;
const ProtocolField = { Name: 4, Adopted: 8, Properties: 28 } as const;
const METHOD_BYTES = 12;
const PROPERTY_BYTES = 8;
const METHOD_LIST_HEADER = 8;
const MethodArg = { Protocol: 0, Selector: 1, Types: 2, Required: 3, Instance: 4 } as const;
const PropertyArg = { Protocol: 0, Name: 1, Attributes: 2, Count: 3 } as const;
const ListArg = { Protocol: 0, Required: 1, Instance: 2, Count: 3 } as const;
const METHOD_FIELDS = {
  required: { instance: 12, class: 16 },
  optional: { instance: 20, class: 24 },
} as const;
interface RegistrationHost {
  readonly memory: GuestAccess;
  readonly registry: ClassRegistry;
  readonly protocols: Protocols;
  readonly copyString: (value: string) => number;
}
type Imports = Record<string, (args: GuestArguments) => unknown>;
/** A count word followed by that many pointers. */
const wordList = (memory: GuestAccess, list: number): number[] =>
  Array.from({ length: list ? memory.read(list) : 0 }, (_, index) =>
    memory.read(list + WORD + index * WORD),
  );
const methodsOf = (memory: GuestAccess, protocol: number, field: number): number[] => {
  const list = protocol ? memory.read(protocol + field) : 0;
  return Array.from(
    { length: list ? memory.read(list + WORD) : 0 },
    (_, index) => list + METHOD_LIST_HEADER + index * METHOD_BYTES,
  );
};
const classProtocols = (memory: GuestAccess, cls: number): number[] => {
  const data = cls ? memory.read(cls + ClassField.Data) & ~DATA_FLAGS : 0;
  return wordList(memory, data ? memory.read(data + CLASS_PROTOCOLS) : 0);
};
/** Protocols built at run time, their method lists, and the protocol and class lists. */
export function protocolRegistrationImports({
  memory,
  registry,
  protocols,
  copyString,
}: RegistrationHost): Imports {
  const { read, write } = memory;
  const arrays = { write, allocate: memory.zero };
  const unregistered = new Set<number>();
  const methodField = (required: number, instance: number): number =>
    METHOD_FIELDS[required ? "required" : "optional"][instance ? "instance" : "class"];
  const addMethod = (a: GuestArguments): void => {
    const protocol = a(MethodArg.Protocol);
    if (!unregistered.has(protocol) || !a(MethodArg.Selector)) return;
    const field = protocol + methodField(a(MethodArg.Required), a(MethodArg.Instance));
    const [list, entry] = grownList(memory, read(field), METHOD_BYTES);
    write(entry, registry.selector(memory.cString(a(MethodArg.Selector))));
    write(entry + WORD, a(MethodArg.Types) ? copyString(memory.cString(a(MethodArg.Types))) : 0);
    write(field, list);
  };
  const addProperty = (a: GuestArguments): void => {
    const protocol = a(PropertyArg.Protocol);
    if (!unregistered.has(protocol) || !a(PropertyArg.Name)) return;
    const field = protocol + ProtocolField.Properties;
    const [list, entry] = grownList(memory, read(field), PROPERTY_BYTES);
    const attributes = readAttributes(memory, a(PropertyArg.Attributes), a(PropertyArg.Count));
    write(entry, copyString(memory.cString(a(PropertyArg.Name))));
    write(entry + WORD, copyString(formatAttributes(attributes)));
    write(field, list);
  };
  return {
    _objc_allocateProtocol: (a) => {
      const name = memory.cString(a(0));
      if (protocols.has(name)) return 0;
      const protocol = memory.zero(PROTOCOL_BYTES);
      write(protocol + ProtocolField.Name, copyString(name));
      write(protocol + PROTOCOL_SIZE_OFFSET, PROTOCOL_SIZE);
      unregistered.add(protocol);
      return protocol;
    },
    _objc_registerProtocol: (a) => {
      if (unregistered.delete(a(0))) protocols.register(a(0));
    },
    _protocol_addMethodDescription: addMethod,
    _protocol_addProperty: addProperty,
    _protocol_addProtocol: (a) => {
      const [protocol, addition] = [a(0), a(1)];
      if (
        !unregistered.has(protocol) ||
        !addition ||
        wordList(memory, read(protocol + ProtocolField.Adopted)).includes(addition)
      )
        return;
      const adopted = [...wordList(memory, read(protocol + ProtocolField.Adopted)), addition];
      const list = memory.zero((adopted.length + 1) * WORD);
      [adopted.length, ...adopted].forEach((item, index) => write(list + index * WORD, item));
      write(protocol + ProtocolField.Adopted, list);
    },
    _protocol_copyMethodDescriptionList: (a) => {
      const entries = methodsOf(
        memory,
        a(ListArg.Protocol),
        methodField(a(ListArg.Required), a(ListArg.Instance)),
      );
      if (a(ListArg.Count)) write(a(ListArg.Count), entries.length);
      if (!entries.length) return 0;
      const copy = memory.zero(entries.length * ATTRIBUTE_BYTES);
      entries.forEach((entry, index) => {
        write(copy + index * ATTRIBUTE_BYTES, read(entry));
        write(copy + index * ATTRIBUTE_BYTES + WORD, read(entry + WORD));
      });
      return copy;
    },
    _objc_copyProtocolList: (a) => guestArray(arrays, protocols.list(), a(0)),
    _class_copyProtocolList: (a) => guestArray(arrays, classProtocols(memory, a(0)), a(1)),
  };
}
