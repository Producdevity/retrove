import { ClassField, type ClassRegistry } from "./class-registry";
import type { GuestAccess } from "./guest-access";
import type { GuestArguments } from "./host";
import { formatAttributes, readAttributes } from "./property-attributes";

const DATA_FLAGS = 3;
const WORD = 4;
const ReadOnly = { InstanceSize: 8, IvarLayout: 12, Ivars: 28, WeakIvarLayout: 32, Properties: 36 };
/** ivar_list_t and property_list_t share an entsize, a count, and then fixed-size entries. */
export const List = { Entsize: 0, Count: 4, First: 8 } as const;
const IVAR_BYTES = 20;
const PROPERTY_BYTES = 8;
const MAX_ALIGNMENT_SHIFT = 12;
const IvarArg = { Class: 0, Name: 1, Size: 2, Alignment: 3, Types: 4 } as const;
const PropertyArg = { Class: 0, Name: 1, Attributes: 2, Count: 3 } as const;
interface BuilderHost {
  readonly memory: GuestAccess;
  readonly registry: ClassRegistry;
  /** Classes from objc_allocateClassPair that are not registered yet. */
  readonly pending: ReadonlyMap<number, string>;
  readonly copyString: (value: string) => number;
}
type Imports = Record<string, (args: GuestArguments) => number | void>;
const readOnlyOf = (memory: GuestAccess, cls: number): number =>
  memory.read(cls + ClassField.Data) & ~DATA_FLAGS;

function entriesOf(memory: GuestAccess, list: number, stride: number): number[] {
  if (!list) return [];
  return Array.from(
    { length: memory.read(list + List.Count) },
    (_, index) => list + List.First + index * stride,
  );
}
/** A copy of `list` with room for one more entry; returns the new list and the free entry. */
export function grownList(memory: GuestAccess, list: number, stride: number): [number, number] {
  const count = list ? memory.read(list + List.Count) : 0;
  const grown = memory.zero(List.First + (count + 1) * stride);
  memory.write(grown + List.Entsize, stride);
  memory.write(grown + List.Count, count + 1);
  if (count) memory.writeBytes(grown + List.First, memory.bytes(list + List.First, count * stride));
  return [grown, grown + List.First + count * stride];
}
function ivarBuilder({ memory, registry, pending, copyString }: BuilderHost) {
  const { read, write } = memory;
  return (a: GuestArguments): number => {
    const cls = a(IvarArg.Class),
      size = a(IvarArg.Size),
      shift = a(IvarArg.Alignment);
    const name = a(IvarArg.Name) ? memory.cString(a(IvarArg.Name)) : "";
    if (!pending.has(cls) || !name || shift > MAX_ALIGNMENT_SHIFT) return 0;
    const ro = readOnlyOf(memory, cls),
      list = read(ro + ReadOnly.Ivars);
    const taken = entriesOf(memory, list, IVAR_BYTES).some(
      (ivar) => memory.cString(read(ivar + WORD)) === name,
    );
    if (taken) return 0;
    const alignment = 1 << shift,
      offset = Math.ceil(read(ro + ReadOnly.InstanceSize) / alignment) * alignment;
    const [grown, added] = grownList(memory, list, IVAR_BYTES);
    const offsetCell = memory.zero(WORD);
    write(offsetCell, offset);
    [
      offsetCell,
      copyString(name),
      a(IvarArg.Types) ? copyString(memory.cString(a(IvarArg.Types))) : 0,
      shift,
      size,
    ].forEach((value, index) => write(added + index * WORD, value));
    write(ro + ReadOnly.Ivars, grown);
    write(ro + ReadOnly.InstanceSize, offset + size);
    registry.classes.set(cls, { ...registry.record(cls), size: offset + size });
    return 1;
  };
}
function propertyBuilder({ memory, registry, copyString }: BuilderHost) {
  const { read, write } = memory;
  return (a: GuestArguments, replace: boolean): number => {
    const cls = a(PropertyArg.Class);
    const info = registry.classes.get(cls);
    if (!info || info.isMeta || !a(PropertyArg.Name)) return 0;
    const name = memory.cString(a(PropertyArg.Name)),
      ro = readOnlyOf(memory, cls),
      list = read(ro + ReadOnly.Properties);
    const found = entriesOf(memory, list, PROPERTY_BYTES).find(
      (property) => memory.cString(read(property)) === name,
    );
    const attributes = copyString(
      formatAttributes(readAttributes(memory, a(PropertyArg.Attributes), a(PropertyArg.Count))),
    );
    if (found) {
      if (replace) write(found + WORD, attributes);
      return Number(replace);
    }
    const [grown, added] = grownList(memory, list, PROPERTY_BYTES);
    write(added, copyString(name));
    write(added + WORD, attributes);
    write(ro + ReadOnly.Properties, grown);
    return 1;
  };
}
/** class_addIvar, class_addProperty and the layout setters for classes under construction. */
export function classBuilderImports(host: BuilderHost): Imports {
  const addProperty = propertyBuilder(host);
  const setLayout = (field: number) => (a: GuestArguments) => {
    if (host.pending.has(a(0))) host.memory.write(readOnlyOf(host.memory, a(0)) + field, a(1));
  };
  return {
    _class_addIvar: ivarBuilder(host),
    _class_addProperty: (a) => addProperty(a, false),
    _class_replaceProperty: (a) => void addProperty(a, true),
    _class_setIvarLayout: setLayout(ReadOnly.IvarLayout),
    _class_setWeakIvarLayout: setLayout(ReadOnly.WeakIvarLayout),
  };
}
