import type { ToolboxFunctions } from "../host";
import type { GuestMemory } from "../../../memory/guest-memory";
import { readString, read32 } from "../../../memory/guest-memory";

export type Value = string | number | Uint8Array | Value[] | Map<string, Value>;
const FIRST_OBJECT = 0x600000;
const OBJECT_BYTES = 16;
const Argument = { Third: 2 } as const;

/** Enough of Core Foundation to make values and look at them; it counts what is still owned. */
export function fakeCoreFoundation(
  cpu: GuestMemory,
  heap: { alloc(bytes: number): number },
): {
  functions: ToolboxFunctions;
  make(value: Value): number;
  value(at: number): Value;
  owners(at: number): number;
} {
  const objects = new Map<number, { value: Value; owners: number }>();
  const add = (value: Value): number => {
    const at = FIRST_OBJECT + objects.size * OBJECT_BYTES;
    objects.set(at, { value, owners: 1 });
    return at;
  };
  const find = (at: number) => {
    const found = objects.get(at);
    if (!found?.owners) throw new Error(`no object at ${at}`);
    return found;
  };
  const count = (at: number, change: number): number => {
    find(at).owners += change;
    return at;
  };
  const bytes = new Map<number, number>();
  return {
    functions: {
      _CFStringCreateWithCString: (a) => add(readString(cpu, a(1))),
      _CFNumberCreate: (a) => add(read32(cpu, a(Argument.Third)) | 0),
      _CFDataCreate: (a) => add(cpu.read(a(1), a(Argument.Third)).slice()),
      _CFDataGetLength: (a) => {
        const { value } = find(a(0));
        return value instanceof Uint8Array ? value.length : 0;
      },
      _CFDataGetBytePtr: (a) => {
        const { value } = find(a(0));
        if (!(value instanceof Uint8Array)) return 0;
        const at = bytes.get(a(0)) ?? heap.alloc(value.length);
        bytes.set(a(0), at);
        cpu.write(at, value);
        return at;
      },
      _CFArrayCreateMutable: () => add([]),
      _CFArrayAppendValue: (a) => {
        const { value } = find(a(0));
        if (Array.isArray(value)) value.push(find(count(a(1), 1)).value);
        return 0;
      },
      _CFDictionaryCreateMutable: () => add(new Map<string, Value>()),
      _CFDictionarySetValue: (a) => {
        const { value } = find(a(0)),
          key = find(count(a(1), 1)).value;
        if (value instanceof Map && typeof key === "string")
          value.set(key, find(count(a(Argument.Third), 1)).value);
        return 0;
      },
      _CFRetain: (a) => count(a(0), 1),
      _CFRelease: (a) => {
        count(a(0), -1);
        return 0;
      },
    },
    make: add,
    value: (at) => find(at).value,
    owners: (at) => objects.get(at)?.owners ?? 0,
  };
}
