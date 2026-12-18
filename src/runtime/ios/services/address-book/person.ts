import { Argument } from "../../objc/host";
import {
  AddressBookError,
  ERROR_DOMAIN,
  KIND_ORGANIZATION,
  MULTI_VALUE_MASK,
  PERSON_PROPERTY_TYPES,
  PersonProperty,
  PropertyType,
} from "./constants";
import type { AddressBookFunctions, AddressBookHost } from "./host";
import type { installMultiValues } from "./multi-value";

const CLASS = "ABPerson";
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

/** People created in memory: ABPersonCreate and the record accessors. */
export function installPeople(
  host: AddressBookHost,
  multi: Pick<ReturnType<typeof installMultiValues>, "typeOf" | "snapshot">,
) {
  const klass = host.hostClass(CLASS, "NSObject");
  const people = new Map<number, Values>();
  /** Reports a refused operation through a CFError** and returns false. */
  const fail = (errorOut: number, code: number): number => {
    if (errorOut) host.write(errorOut, host.retain(host.error(code, ERROR_DOMAIN)));
    return 0;
  };
  const accepts = (type: number, value: number): boolean => {
    if (!value) return false;
    if (type & MULTI_VALUE_MASK) return multi.typeOf(value) === type;
    return host.isKind(value, SINGLE_CLASS.get(type) ?? "");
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
  host.method(CLASS, false, "dealloc", async (self) => {
    const values = people.get(self);
    people.delete(self);
    for (const value of values?.values() ?? []) await host.release(value);
    host.destroy(self);
  });
  const functions: AddressBookFunctions = {
    _ABPersonCreate: () => {
      const person = host.alloc(klass);
      people.set(person, new Map());
      return person;
    },
    _ABPersonGetTypeOfProperty: (a) =>
      PERSON_PROPERTY_TYPES.get(a(Argument.First)) ?? PropertyType.Invalid,
    _ABRecordCopyValue: (a) => {
      const value = people.get(a(Argument.First))?.get(a(Argument.Second));
      return value ? host.retain(value) : 0;
    },
    _ABRecordSetValue: async (a) => {
      const values = people.get(a(Argument.First));
      const property = a(Argument.Second);
      const value = a(Argument.Third);
      const type = PERSON_PROPERTY_TYPES.get(property);
      if (!values || type === undefined || !accepts(type, value))
        return fail(a(Argument.Fourth), AddressBookError.NotPermittedByStore);
      const stored =
        type & MULTI_VALUE_MASK ? multi.snapshot(value) : await host.send(value, "copy", []);
      const previous = values.get(property);
      values.set(property, stored);
      if (previous) await host.release(previous);
      return 1;
    },
    _ABRecordRemoveValue: async (a) => {
      const values = people.get(a(Argument.First));
      const property = a(Argument.Second);
      if (!values || !PERSON_PROPERTY_TYPES.has(property))
        return fail(a(Argument.Third), AddressBookError.NotPermittedByStore);
      const previous = values.get(property);
      values.delete(property);
      if (previous) await host.release(previous);
      return 1;
    },
    _ABRecordCopyCompositeName: async (a) => {
      const values = people.get(a(Argument.First));
      const name = values ? await compositeName(values) : "";
      return name ? host.retain(host.string(name)) : 0;
    },
  };
  return { functions, fail };
}
