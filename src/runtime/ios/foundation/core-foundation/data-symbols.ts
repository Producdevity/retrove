import { after } from "../../libc/files/eventually";
import type { CoreFoundationHost } from "./types";
import { Argument } from "./types";

const WORD = Uint32Array.BYTES_PER_ELEMENT;
const NAN_SYMBOL = "_kCFNumberNaN";
const NULL_SYMBOL = "_kCFNull";
const NULL_CLASS = "NSNull";
const POSITIVE_INFINITY = "_kCFNumberPositiveInfinity";
const NEGATIVE_INFINITY = "_kCFNumberNegativeInfinity";
const EPOCH_1970 = "_kCFAbsoluteTimeIntervalSince1970";
const EPOCH_1904 = "_kCFAbsoluteTimeIntervalSince1904";
/** Seconds from the CFAbsoluteTime reference date, 2001-01-01, back to 1970 and to 1904. */
const SECONDS_SINCE_1970 = 978_307_200;
const SECONDS_SINCE_1904 = 3_061_152_000;
const DOUBLE_WORDS = 2;
const KEY_OPERATIONS = 5;
const VALUE_OPERATIONS = 4;
const HEAP_OPERATIONS = 4;
const STRING_HEAP_SHARED = 3;
export const CallbackTable = {
  Array: "_kCFTypeArrayCallBacks",
  DictionaryKey: "_kCFTypeDictionaryKeyCallBacks",
  DictionaryValue: "_kCFTypeDictionaryValueCallBacks",
  CopyDictionaryKey: "_kCFCopyStringDictionaryKeyCallBacks",
  Set: "_kCFTypeSetCallBacks",
  CopySet: "_kCFCopyStringSetCallBacks",
  Bag: "_kCFTypeBagCallBacks",
  CopyBag: "_kCFCopyStringBagCallBacks",
  StringHeap: "_kCFStringBinaryHeapCallBacks",
} as const;
const TABLES: readonly string[] = Object.values(CallbackTable).filter(
  (name) => name !== CallbackTable.StringHeap,
);
const COPYING_TABLES: readonly string[] = [
  CallbackTable.CopyDictionaryKey,
  CallbackTable.CopySet,
  CallbackTable.CopyBag,
];
const VALUE_TABLES: readonly string[] = [CallbackTable.Array, CallbackTable.DictionaryValue];
const DOUBLES = new Map<string, number>([
  [NAN_SYMBOL, NaN],
  [POSITIVE_INFINITY, Infinity],
  [NEGATIVE_INFINITY, -Infinity],
]);
const INTERVALS = new Map<string, number>([
  [EPOCH_1970, SECONDS_SINCE_1970],
  [EPOCH_1904, SECONDS_SINCE_1904],
]);

export interface DataSymbols {
  resolve(name: string): number | null;
  /** Whether a callbacks pointer is the exported table of that name. */
  isTable(pointer: number, name: string): boolean;
}

/** The kCFNumber constants, kCFNull and the kCFType callback tables, created on first lookup. */
export function dataSymbols(host: CoreFoundationHost): DataSymbols {
  const { foundation, send } = host;
  const constants = new Map<string, number>();
  const callbacks: [string, (a: (index: number) => number) => unknown][] = [
    ["retain", (a) => host.retain(a(Argument.Second))],
    ["release", (a) => host.release(a(Argument.Second))],
    ["description", (a) => after(foundation.described(a(0)), (value) => host.makeString(value))],
    ["equal", (a) => (host.equal ? host.equal(a(0), a(1)) : send(a(0), "isEqual:", [a(1)]))],
    ["hash", (a) => (host.hash ? host.hash(a(0)) : send(a(0), "hash"))],
  ];
  const copy = (a: (index: number) => number): number =>
    host.makeString(host.text(a(Argument.Second)));
  function table(name: string): number {
    const count = VALUE_TABLES.includes(name) ? VALUE_OPERATIONS : KEY_OPERATIONS;
    const pointer = host.zero(WORD * (count + 1));
    for (const [i, [operation, handler]] of callbacks.slice(0, count).entries()) {
      const copying = operation === "retain" && COPYING_TABLES.includes(name);
      host.write(
        pointer + WORD * (i + 1),
        host.hostGate({ name: `CFType.${operation}` }, copying ? copy : handler),
      );
    }
    return pointer;
  }
  /** kCFStringBinaryHeapCallBacks: version, retain, release, description, then a string compare. */
  function stringHeapTable(): number {
    const pointer = host.zero(WORD * (HEAP_OPERATIONS + 1));
    const compare: [string, (a: (index: number) => number) => unknown] = [
      "compare",
      (a) => send(a(0), "compare:", [a(1)]),
    ];
    for (const [i, [operation, handler]] of [
      ...callbacks.slice(0, STRING_HEAP_SHARED),
      compare,
    ].entries())
      host.write(
        pointer + WORD * (i + 1),
        host.hostGate({ name: `CFString.${operation}` }, handler),
      );
    return pointer;
  }
  function boxed(value: number): number {
    const pointer = host.zero(WORD * DOUBLE_WORDS);
    host.write(pointer, host.retain(foundation.number(value)));
    return pointer;
  }
  return {
    resolve(name) {
      const known = constants.get(name);
      if (known !== undefined) return known;
      let pointer: number;
      const double = DOUBLES.get(name);
      const interval = INTERVALS.get(name);
      if (double !== undefined) pointer = boxed(double);
      else if (interval !== undefined) {
        pointer = host.zero(WORD * DOUBLE_WORDS);
        const bytes = new DataView(new ArrayBuffer(WORD * DOUBLE_WORDS));
        bytes.setFloat64(0, interval, true);
        host.write(pointer, bytes.getUint32(0, true));
        host.write(pointer + WORD, bytes.getUint32(WORD, true));
      } else if (name === NULL_SYMBOL) {
        pointer = host.zero(WORD);
        host.write(pointer, host.retain(foundation.singleton(NULL_CLASS)));
      } else if (name === CallbackTable.StringHeap) pointer = stringHeapTable();
      else if (TABLES.includes(name)) pointer = table(name);
      else return null;
      constants.set(name, pointer);
      return pointer;
    },
    isTable: (pointer, name) => pointer !== 0 && constants.get(name) === pointer,
  };
}
