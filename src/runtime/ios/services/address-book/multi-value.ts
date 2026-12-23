import { Argument } from "../../objc/host";
import { MULTI_VALUE_MASK, PropertyType } from "./constants";
import type { AddressBookFunctions, AddressBookHost } from "./host";

const CLASS = "ABMultiValue";
const ELEMENT_CLASS = new Map<number, string>([
  [PropertyType.String, "NSString"],
  [PropertyType.Integer, "NSNumber"],
  [PropertyType.Real, "NSNumber"],
  [PropertyType.DateTime, "NSDate"],
  [PropertyType.Dictionary, "NSDictionary"],
]);
interface Entry {
  value: number;
  /** An NSString, or 0 for an unlabelled value. */
  label: number;
  identifier: number;
}
interface MultiValue {
  readonly type: number;
  readonly mutable: boolean;
  readonly entries: Entry[];
  nextIdentifier: number;
}
const isMultiType = (type: number): boolean =>
  (type & MULTI_VALUE_MASK) !== 0 && ELEMENT_CLASS.has(type & ~MULTI_VALUE_MASK);

const entryAt = (state: MultiValue | undefined, index: number): Entry | undefined =>
  state?.entries[index | 0];

interface Store {
  mutableState: (pointer: number) => MultiValue | undefined;
  accepts: (state: MultiValue, value: number) => boolean;
  acceptsLabel: (label: number) => boolean;
  copied: (pointer: number) => Promise<number>;
  releasing: (...pointers: number[]) => Promise<void>;
}

function editFunctions(
  host: AddressBookHost,
  { mutableState, accepts, acceptsLabel, copied, releasing }: Store,
): AddressBookFunctions {
  return {
    _ABMultiValueAddValueAndLabel: async (a) => {
      const state = mutableState(a(Argument.First));
      const label = a(Argument.Third);
      if (!state || !accepts(state, a(Argument.Second)) || !acceptsLabel(label)) return 0;
      const entry = {
        value: await copied(a(Argument.Second)),
        label: await copied(label),
        identifier: state.nextIdentifier++,
      };
      state.entries.push(entry);
      if (a(Argument.Fourth)) host.write(a(Argument.Fourth), entry.identifier);
      return 1;
    },
    _ABMultiValueInsertValueAndLabelAtIndex: async (a) => {
      const state = mutableState(a(Argument.First)),
        [value, label, output] = [a(Argument.Second), a(Argument.Third), a(Argument.Fifth)];
      const index = a(Argument.Fourth) | 0;
      if (!state || index < 0 || index > state.entries.length) return 0;
      if (!accepts(state, value) || !acceptsLabel(label)) return 0;
      const identifier = state.nextIdentifier++;
      const entry = { value: await copied(value), label: await copied(label), identifier };
      state.entries.splice(index, 0, entry);
      if (output) host.write(output, identifier);
      return 1;
    },
    _ABMultiValueRemoveValueAndLabelAtIndex: async (a) => {
      const state = mutableState(a(Argument.First));
      const entry = entryAt(state, a(Argument.Second));
      if (!state || !entry) return 0;
      state.entries.splice(a(Argument.Second) | 0, 1);
      await releasing(entry.value, entry.label);
      return 1;
    },
    _ABMultiValueReplaceValueAtIndex: async (a) => {
      const state = mutableState(a(Argument.First));
      const entry = entryAt(state, a(Argument.Third));
      if (!state || !entry || !accepts(state, a(Argument.Second))) return 0;
      const previous = entry.value;
      entry.value = await copied(a(Argument.Second));
      await releasing(previous);
      return 1;
    },
    _ABMultiValueReplaceLabelAtIndex: async (a) => {
      const entry = entryAt(mutableState(a(Argument.First)), a(Argument.Third));
      const label = a(Argument.Second);
      if (!entry || !acceptsLabel(label)) return 0;
      const previous = entry.label;
      entry.label = await copied(label);
      await releasing(previous);
      return 1;
    },
  };
}

function readFunctions(
  host: AddressBookHost,
  values: ReadonlyMap<number, MultiValue>,
  retained: (pointer: number) => number,
): AddressBookFunctions {
  return {
    _ABMultiValueGetPropertyType: (a) =>
      values.get(a(Argument.First))?.type ?? PropertyType.Invalid,
    _ABMultiValueGetCount: (a) => values.get(a(Argument.First))?.entries.length ?? 0,
    _ABMultiValueCopyValueAtIndex: (a) =>
      retained(entryAt(values.get(a(Argument.First)), a(Argument.Second))?.value ?? 0),
    _ABMultiValueCopyLabelAtIndex: (a) =>
      retained(entryAt(values.get(a(Argument.First)), a(Argument.Second))?.label ?? 0),
    _ABMultiValueGetIdentifierAtIndex: (a) =>
      entryAt(values.get(a(Argument.First)), a(Argument.Second))?.identifier ?? -1,
    _ABMultiValueGetIndexForIdentifier: (a) => {
      const identifier = a(Argument.Second) | 0;
      const entries = values.get(a(Argument.First))?.entries ?? [];
      return entries.findIndex((entry) => entry.identifier === identifier);
    },
    _ABMultiValueGetFirstIndexOfValue: async (a) => {
      const wanted = a(Argument.Second);
      for (const [index, { value }] of (values.get(a(Argument.First))?.entries ?? []).entries())
        if (wanted && (await host.send(value, "isEqual:", [wanted]))) return index;
      return -1;
    },
    _ABMultiValueCopyArrayOfAllValues: (a) => {
      const state = values.get(a(Argument.First));
      return state ? host.array(state.entries.map((entry) => entry.value)) : 0;
    },
  };
}

/** ABMultiValue and ABMutableMultiValue: labelled values of one property type. */
export function installMultiValues(host: AddressBookHost) {
  const klass = host.hostClass(CLASS, "NSObject");
  const values = new Map<number, MultiValue>();
  const retained = (pointer: number): number => (pointer ? host.retain(pointer) : 0);
  const releasing = async (...pointers: number[]) => {
    for (const pointer of pointers) if (pointer) await host.release(pointer);
  };
  const copied = (pointer: number): Promise<number> =>
    pointer ? host.send(pointer, "copy", []) : Promise.resolve(0);
  const duplicate = (state: MultiValue, mutable: boolean): number => {
    const pointer = host.alloc(klass);
    const entries = state.entries.map((entry) => ({
      ...entry,
      value: host.retain(entry.value),
      label: retained(entry.label),
    }));
    values.set(pointer, { ...state, mutable, entries });
    return pointer;
  };
  const accepts = (state: MultiValue, value: number): boolean => {
    const element = ELEMENT_CLASS.get(state.type & ~MULTI_VALUE_MASK);
    return !!value && !!element && host.isKind(value, element);
  };
  const acceptsLabel = (label: number): boolean => !label || host.isKind(label, "NSString");
  const mutableState = (pointer: number): MultiValue | undefined => {
    const state = values.get(pointer);
    return state?.mutable ? state : undefined;
  };
  host.method(CLASS, false, "dealloc", async (self) => {
    const state = values.get(self);
    values.delete(self);
    for (const entry of state?.entries ?? []) await releasing(entry.value, entry.label);
    host.destroy(self);
  });
  const store: Store = { mutableState, accepts, acceptsLabel, copied, releasing };
  const functions: AddressBookFunctions = {
    ...editFunctions(host, store),
    ...readFunctions(host, values, retained),
    _ABMultiValueCreateMutable: (a) => {
      const type = a(Argument.First);
      if (!isMultiType(type)) return 0;
      const pointer = host.alloc(klass);
      values.set(pointer, { type, mutable: true, entries: [], nextIdentifier: 0 });
      return pointer;
    },
    _ABMultiValueCreateMutableCopy: (a) => {
      const state = values.get(a(Argument.First));
      return state ? duplicate(state, true) : 0;
    },
  };
  return {
    functions,
    /** The values and labels of a multi-value, which it keeps. */
    entries: (pointer: number): readonly Readonly<Pick<Entry, "value" | "label">>[] =>
      values.get(pointer)?.entries ?? [],
    typeOf: (pointer: number) => values.get(pointer)?.type ?? PropertyType.Invalid,
    /** An immutable copy the caller owns, taking its own reference to every value and label. */
    snapshot: (pointer: number): number => {
      const state = values.get(pointer);
      return state ? duplicate(state, false) : 0;
    },
  };
}
export type MultiValues = ReturnType<typeof installMultiValues>;
