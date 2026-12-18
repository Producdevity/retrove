import type { GuestArguments } from "../../objc/host";
import { ExceptionName } from "../exceptions";
import { KEY_CALLBACK_WORDS, VALUE_CALLBACK_WORDS } from "./callbacks";
import { TableKind, type TableFunction, type TableRegistry } from "./registry";
import type { PointerTable } from "./table";

const MAP = TableKind.Map;
const Member = { Table: 0, Key: 1, OriginalKey: 2, Value: 3 } as const;
const Insert = { Table: 0, Key: 1, Value: 2 } as const;
const Enumerate = { Destination: 0, Table: 1 } as const;
const Next = { Enumerator: 0, Key: 1, Value: 2 } as const;
const words = (a: GuestArguments, start: number, count: number): number[] =>
  Array.from({ length: count }, (_, index) => a(start + index));

/** NSCreateMapTable and the NSMap* functions over the tables it returns. */
export function mapTableFunctions(registry: TableRegistry): Record<string, TableFunction> {
  const { host } = registry;
  const table = (pointer: number): PointerTable => registry.get(pointer, MAP);
  const create = (a: GuestArguments): number =>
    registry.create(
      MAP,
      words(a, 0, KEY_CALLBACK_WORDS),
      words(a, KEY_CALLBACK_WORDS, VALUE_CALLBACK_WORDS),
    );
  const describe = async (pointer: number): Promise<string> => {
    const found = table(pointer),
      values = found.values;
    let text = "";
    for (const entry of found.entries())
      text += `${await found.keys.describe(entry.key)} = ${values ? await values.describe(entry.value) : ""};\n`;
    return text;
  };
  return {
    _NSCreateMapTable: create,
    _NSCreateMapTableWithZone: create,
    _NSCopyMapTableWithZone: (a) => registry.copy(a(0), MAP),
    _NSFreeMapTable: (a) => registry.free(a(0), MAP),
    _NSResetMapTable: (a) => table(a(0)).clear(),
    _NSCountMapTable: (a) => table(a(0)).count,
    _NSMapGet: async (a) => (await table(a(0)).find(a(1)))?.value ?? 0,
    _NSMapMember: async (a) => {
      const entry = await table(a(Member.Table)).find(a(Member.Key));
      if (!entry) return 0;
      if (a(Member.OriginalKey)) host.write(a(Member.OriginalKey), entry.key);
      if (a(Member.Value)) host.write(a(Member.Value), entry.value);
      return 1;
    },
    _NSMapRemove: async (a) => {
      const found = table(a(0)),
        entry = await found.find(a(1));
      if (entry) await found.remove(entry);
    },
    _NSAllMapTableKeys: (a) =>
      host.autorelease(
        host.array(
          table(a(0))
            .entries()
            .map((entry) => entry.key),
        ),
      ),
    _NSAllMapTableValues: (a) =>
      host.autorelease(
        host.array(
          table(a(0))
            .entries()
            .map((entry) => entry.value),
        ),
      ),
    _NSEnumerateMapTable: (a) => registry.begin(a(Enumerate.Destination), a(Enumerate.Table), MAP),
    _NSNextMapEnumeratorPair: (a) => {
      const entry = registry.next(a(Next.Enumerator));
      if (!entry) return 0;
      if (a(Next.Key)) host.write(a(Next.Key), entry.key);
      if (a(Next.Value)) host.write(a(Next.Value), entry.value);
      return 1;
    },
    _NSEndMapTableEnumeration: (a) => registry.end(a(0)),
    _NSStringFromMapTable: async (a) => host.string(await describe(a(0))),
    _NSCompareMapTables: async (a) => {
      const left = table(a(0)),
        right = table(a(1));
      if (left.count !== right.count) return 0;
      for (const entry of left.entries())
        if ((await right.find(entry.key))?.value !== entry.value) return 0;
      return 1;
    },
    ...insertions(registry),
  };
}
function insertions(registry: TableRegistry): Record<string, TableFunction> {
  const { host } = registry;
  const rejected = (name: string, found: PointerTable, key: number) =>
    key === found.marker
      ? host.raise(ExceptionName.InvalidArgument, `*** ${name}(): attempt to insert notAKeyMarker`)
      : undefined;
  const target = (a: GuestArguments) => registry.get(a(Insert.Table), TableKind.Map);
  return {
    _NSMapInsert: async (a) => {
      const found = target(a),
        key = a(Insert.Key);
      const raised = rejected("NSMapInsert", found, key);
      if (raised) return raised;
      const entry = await found.find(key);
      if (entry) await found.replaceValue(entry, a(Insert.Value));
      else await found.add(key, a(Insert.Value));
    },
    _NSMapInsertIfAbsent: async (a) => {
      const found = target(a),
        key = a(Insert.Key);
      const raised = rejected("NSMapInsertIfAbsent", found, key);
      if (raised) return raised;
      const entry = await found.find(key);
      if (entry) return entry.key;
      await found.add(key, a(Insert.Value));
      return 0;
    },
    _NSMapInsertKnownAbsent: async (a) => {
      const found = target(a),
        key = a(Insert.Key);
      const raised = rejected("NSMapInsertKnownAbsent", found, key);
      if (raised) return raised;
      if (await found.find(key))
        return host.raise(
          ExceptionName.InvalidArgument,
          "*** NSMapInsertKnownAbsent(): key not absent from table",
        );
      await found.add(key, a(Insert.Value));
    },
  };
}
