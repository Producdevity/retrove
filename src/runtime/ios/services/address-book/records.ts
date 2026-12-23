import { Argument } from "../../objc/host";
import {
  AddressBookError,
  ERROR_DOMAIN,
  GROUP_NAME,
  GROUP_PROPERTY_TYPES,
  KIND_ORGANIZATION,
  MULTI_VALUE_MASK,
  PERSON_PROPERTY_TYPES,
  PersonProperty,
  PropertyType,
  RecordType,
} from "./constants";
import type { AddressBookFunctions, AddressBookHost } from "./host";
import type { MultiValues } from "./multi-value";

const PERSON_CLASS = "ABPerson";
const GROUP_CLASS = "ABGroup";
const SINGLE_CLASS = new Map<number, string>([
  [PropertyType.String, "NSString"],
  [PropertyType.Integer, "NSNumber"],
  [PropertyType.Real, "NSNumber"],
  [PropertyType.DateTime, "NSDate"],
  [PropertyType.Dictionary, "NSDictionary"],
]);
const NAME_ORDER = [
  PersonProperty.Prefix,
  PersonProperty.FirstName,
  PersonProperty.MiddleName,
  PersonProperty.LastName,
  PersonProperty.Suffix,
];
type Values = Map<number, number>;
interface AddressRecord {
  readonly type: number;
  readonly values: Values;
}
const propertyTypes = ({ type }: AddressRecord): ReadonlyMap<number, number> =>
  type === RecordType.Group ? GROUP_PROPERTY_TYPES : PERSON_PROPERTY_TYPES;

interface RecordStore {
  readonly records: ReadonlyMap<number, AddressRecord>;
  readonly create: (type: number) => number;
  readonly fail: (errorOut: number, code: number) => number;
  readonly nameOf: (pointer: number) => Promise<string>;
}

function recordFunctions(
  host: AddressBookHost,
  multi: Pick<MultiValues, "typeOf" | "snapshot">,
  { records, create, fail, nameOf }: RecordStore,
): AddressBookFunctions {
  const accepts = (type: number, value: number): boolean => {
    if (!value) return false;
    if (type & MULTI_VALUE_MASK) return multi.typeOf(value) === type;
    return host.isKind(value, SINGLE_CLASS.get(type) ?? "");
  };
  return {
    _ABPersonCreate: () => create(RecordType.Person),
    _ABRecordGetRecordType: (a) => records.get(a(Argument.First))?.type ?? RecordType.Person,
    _ABPersonGetTypeOfProperty: (a) =>
      PERSON_PROPERTY_TYPES.get(a(Argument.First)) ?? PropertyType.Invalid,
    _ABRecordCopyValue: (a) => {
      const value = records.get(a(Argument.First))?.values.get(a(Argument.Second));
      return value ? host.retain(value) : 0;
    },
    _ABRecordSetValue: async (a) => {
      const record = records.get(a(Argument.First));
      const property = a(Argument.Second);
      const value = a(Argument.Third);
      const type = record && propertyTypes(record).get(property);
      if (!record || type === undefined || !accepts(type, value))
        return fail(a(Argument.Fourth), AddressBookError.NotPermittedByStore);
      const stored =
        type & MULTI_VALUE_MASK ? multi.snapshot(value) : await host.send(value, "copy", []);
      const previous = record.values.get(property);
      record.values.set(property, stored);
      if (previous) await host.release(previous);
      return 1;
    },
    _ABRecordRemoveValue: async (a) => {
      const record = records.get(a(Argument.First));
      const property = a(Argument.Second);
      if (!record || !propertyTypes(record).has(property))
        return fail(a(Argument.Third), AddressBookError.NotPermittedByStore);
      const previous = record.values.get(property);
      record.values.delete(property);
      if (previous) await host.release(previous);
      return 1;
    },
    _ABRecordCopyCompositeName: async (a) => {
      const name = await nameOf(a(Argument.First));
      return name ? host.retain(host.string(name)) : 0;
    },
  };
}

/** People and groups created in memory, and the record accessors. */
export function installRecords(
  host: AddressBookHost,
  multi: Pick<MultiValues, "typeOf" | "snapshot">,
  /** Lets go of what else is kept for a record that is freed. */
  released: (record: number) => Promise<void>,
) {
  const classes = new Map<number, number>();
  const records = new Map<number, AddressRecord>();
  const create = (type: number): number => {
    const record = host.alloc(classes.get(type) ?? 0);
    records.set(record, { type, values: new Map() });
    return record;
  };
  /** Reports a refused operation through a CFError** and returns false. */
  const fail = (errorOut: number, code: number): number => {
    if (errorOut) host.write(errorOut, host.retain(host.error(code, ERROR_DOMAIN)));
    return 0;
  };
  const text = (values: Values, property: { readonly id: number }): string => {
    const value = values.get(property.id);
    return value ? host.text(value) : "";
  };
  async function compositeName(values: Values): Promise<string> {
    const personal = NAME_ORDER.map((property) => text(values, property))
      .filter(Boolean)
      .join(" ");
    const organization = text(values, PersonProperty.Organization);
    const kind = values.get(PersonProperty.Kind.id);
    const organizational = !!kind && (await host.send(kind, "intValue", [])) === KIND_ORGANIZATION;
    return (organizational ? organization || personal : personal || organization) || "";
  }
  for (const [type, name] of [
    [RecordType.Person, PERSON_CLASS],
    [RecordType.Group, GROUP_CLASS],
  ] as const) {
    classes.set(type, host.hostClass(name, "NSObject"));
    host.method(name, false, "dealloc", async (self) => {
      await released(self);
      const record = records.get(self);
      records.delete(self);
      for (const value of record?.values.values() ?? []) await host.release(value);
      host.destroy(self);
    });
  }
  const nameOf = async (pointer: number): Promise<string> => {
    const record = records.get(pointer);
    if (!record) return "";
    return record.type === RecordType.Group
      ? text(record.values, { id: GROUP_NAME })
      : compositeName(record.values);
  };
  const functions = recordFunctions(host, multi, { records, create, fail, nameOf });
  return {
    functions,
    fail,
    create,
    nameOf,
    /** The type of a record, or undefined for any other pointer. */
    typeOf: (pointer: number) => records.get(pointer)?.type,
    /** The value of a property, which the record keeps, or 0. */
    value: (pointer: number, property: number) => records.get(pointer)?.values.get(property) ?? 0,
    set: (pointer: number, property: number, value: number): Promise<unknown> =>
      Promise.resolve(
        functions["_ABRecordSetValue"]?.((index) => [pointer, property, value][index] ?? 0),
      ),
  };
}
export type AddressRecords = ReturnType<typeof installRecords>;
