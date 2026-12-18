import type { GuestAccess } from "./guest-access";
import type { GuestArguments } from "./host";
import { classBuilderImports } from "./class-builders";
import { ClassField, type ClassRegistry } from "./class-registry";

const READ_ONLY_PROTOCOLS = 24;
const DATA_FLAGS = 3;
const WORD = 4;
const Argument = { Class: 0, Protocol: 1, Name: 1 } as const;
type Imports = Record<string, (args: GuestArguments) => number | void>;

/** Classes the guest creates at run time. */
export function classPairImports(
  memory: GuestAccess,
  registry: ClassRegistry,
  created: Set<number>,
  copyString: (value: string) => number,
): Imports {
  const { read, write } = memory;
  const pending = new Map<number, string>();
  return {
    ...classBuilderImports({ memory, registry, pending, copyString }),
    _objc_allocateClassPair: (args) => {
      const name = memory.cString(args(Argument.Name));
      if (registry.names.has(name)) return 0;
      const parent = args(Argument.Class) ? registry.record(args(Argument.Class)) : undefined;
      const pointer = registry.hostClass(name, parent?.name ?? null, parent?.size);
      // The class stays invisible to lookups until it is registered.
      registry.names.delete(name);
      pending.set(pointer, name);
      created.add(pointer);
      return pointer;
    },
    _objc_registerClassPair: (args) => {
      const name = pending.get(args(Argument.Class));
      if (name === undefined) return;
      pending.delete(args(Argument.Class));
      registry.names.set(name, args(Argument.Class));
    },
    _objc_disposeClassPair: (args) => {
      const pointer = args(Argument.Class),
        info = registry.classes.get(pointer);
      if (!info) return;
      pending.delete(pointer);
      if (registry.names.get(info.name) === pointer) registry.names.delete(info.name);
      registry.classes.delete(read(pointer));
      registry.classes.delete(pointer);
    },
    _class_addProtocol: (args) => {
      const protocol = args(Argument.Protocol);
      if (!args(Argument.Class) || !protocol) return 0;
      const field =
        (read(args(Argument.Class) + ClassField.Data) & ~DATA_FLAGS) + READ_ONLY_PROTOCOLS;
      const list = read(field);
      const adopted = Array.from({ length: list ? read(list) : 0 }, (_, index) =>
        read(list + WORD + index * WORD),
      );
      if (adopted.includes(protocol)) return 0;
      adopted.push(protocol);
      const grown = memory.zero((adopted.length + 1) * WORD);
      [adopted.length, ...adopted].forEach((item, index) => write(grown + index * WORD, item));
      write(field, grown);
      return 1;
    },
  };
}
