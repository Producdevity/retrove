import { after } from "../libc/files/eventually";
import { timeFunctions } from "../media/time/functions";
import { DataField } from "../foundation/data";
import { decimalFunctions } from "../foundation/decimal/functions";
import { isKind, type ObjcCore } from "./core";
import type { FoundationFrameworks } from "./foundation-frameworks";
import { Argument, type GuestArguments } from "./host";
import { decimalSeparator } from "./locale-separator";
import { corePointerTables } from "./pointer-tables";
import type { GuestFunctions } from "./runtime-functions";

const LOG_LIMIT = 512;
const WORD_BYTES = 4;
const USER_NAME = "mobile";
const FULL_USER_NAME = "Mobile User";
const DIGITS = /\d+/g;
/** NSRange results come back through the caller's buffer, as for any 8-byte struct on armv7. */
const RangeArgument = {
  Result: 0,
  Location: 1,
  Length: 2,
  OtherLocation: 3,
  OtherLength: 4,
} as const;
const UNOWNED_RETAIN_COUNT = 0xffffffff;
const USER_DOMAIN_MASK = 1;
/** NSSearchPathDirectory values and the sandbox directory each names. */
const SearchPathDirectory = {
  Library: 5,
  Documents: 9,
  Caches: 13,
  ApplicationSupport: 14,
} as const;
const DIRECTORIES = new Map<number, string>([
  [SearchPathDirectory.Library, "Library"],
  [SearchPathDirectory.Documents, "Documents"],
  [SearchPathDirectory.Caches, "Library/Caches"],
  [SearchPathDirectory.ApplicationSupport, "Library/Application Support"],
]);
/** NSLog and the CoreFoundation, path functions apps call directly. */
export function foundationFunctions(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
): GuestFunctions {
  const { memory, ownership, strings, data, options } = core;
  const { foundation: objects, input } = frameworks;
  const { string } = strings;
  const separator = decimalSeparator(core);
  const log = (message: string) =>
    options.diagnostic("debug", "guest-output", message.slice(0, LOG_LIMIT));
  return {
    ...timeFunctions(memory.writeBytes, log),
    _NSLog: (a: GuestArguments) =>
      after(
        objects.formatted(a(Argument.First), (index) => a(index + 1)),
        log,
      ),
    _CFShow: (a: GuestArguments) =>
      after(a(Argument.First) ? objects.described(a(Argument.First)) : "(null)", log),
    _CFShowStr: (a: GuestArguments) => {
      const value = a(Argument.First) ? strings.text(a(Argument.First)) : undefined;
      if (value === undefined) return log("(null)");
      const mutable = Number(isKind(core, a(Argument.First), "NSMutableString"));
      return log(`Length ${value.length}\nMutable ${mutable}\nContents ${value}`);
    },
    _CFRetain: (a: GuestArguments) => ownership.retain(a(Argument.First)),
    _CFRelease: (a: GuestArguments) => ownership.release(a(Argument.First)),
    _CFEqual: (a: GuestArguments) => frameworks.equalObjects(a(Argument.First), a(Argument.Second)),
    _CFHash: (a: GuestArguments) => frameworks.hashObject(a(Argument.First)),
    _CFGetRetainCount: (a: GuestArguments) =>
      ownership.coreGraphics?.retainCount(a(Argument.First)) ??
      ownership.owned.get(a(Argument.First))?.count ??
      UNOWNED_RETAIN_COUNT,
    _CFDataCreate: (a: GuestArguments) => {
      if (a(Argument.First)) throw new Error("CFDataCreate with a custom allocator is unsupported");
      return data.createData(a(Argument.Second), a(Argument.Third));
    },
    _CFDataGetLength: (a: GuestArguments) => memory.read(a(Argument.First) + DataField.Length),
    _CFDataGetBytePtr: (a: GuestArguments) => memory.read(a(Argument.First) + DataField.Bytes),
    _NSSearchPathForDirectoriesInDomains: (a: GuestArguments) => {
      const directory = DIRECTORIES.get(a(Argument.First));
      const paths =
        a(Argument.Second) & USER_DOMAIN_MASK && directory
          ? [string((a(Argument.Third) ? "/" : "~/") + directory)]
          : [];
      return ownership.autorelease(input.array(paths));
    },
    _NSLogv: (a: GuestArguments) => {
      const list = a(Argument.Second);
      return after(
        objects.formatted(a(Argument.First), (index) => memory.read(list + index * WORD_BYTES)),
        log,
      );
    },
    _NSHomeDirectory: () => string("/"),
    _NSHomeDirectoryForUser: (a: GuestArguments) =>
      !a(Argument.First) || strings.text(a(Argument.First)) === USER_NAME ? string("/") : 0,
    _NSOpenStepRootDirectory: () => string("/"),
    _NSUserName: () => string(USER_NAME),
    _NSFullUserName: () => string(FULL_USER_NAME),
    ...rangeFunctions(memory.write, string, (pointer) => strings.text(pointer)),
    ...decimalFunctions({ read: memory.read, write: memory.write, string, separator }),
    ...corePointerTables(core, input.array).functions,
    _NSTemporaryDirectory: () => string("/tmp/"),
  };
}

function rangeFunctions(
  write: (address: number, value: number) => void,
  string: (text: string) => number,
  text: (pointer: number) => string,
): GuestFunctions {
  const result = (a: GuestArguments, location: number, length: number) => {
    write(a(RangeArgument.Result), location);
    write(a(RangeArgument.Result) + WORD_BYTES, length);
  };
  const ranges = (a: GuestArguments) => {
    const start = a(RangeArgument.Location),
      other = a(RangeArgument.OtherLocation);
    return {
      start,
      end: start + a(RangeArgument.Length),
      other,
      otherEnd: other + a(RangeArgument.OtherLength),
    };
  };
  return {
    _NSStringFromRange: (a: GuestArguments) =>
      string(`{${a(Argument.First)}, ${a(Argument.Second)}}`),
    _NSRangeFromString: (a: GuestArguments) => {
      const numbers = (a(Argument.Second) ? text(a(Argument.Second)) : "").match(DIGITS) ?? [];
      result(a, Number(numbers[0] ?? 0), Number(numbers[1] ?? 0));
    },
    _NSUnionRange: (a: GuestArguments) => {
      const { start, end, other, otherEnd } = ranges(a);
      const location = Math.min(start, other);
      result(a, location, Math.max(end, otherEnd) - location);
    },
    _NSIntersectionRange: (a: GuestArguments) => {
      const { start, end, other, otherEnd } = ranges(a);
      const location = Math.max(start, other),
        limit = Math.min(end, otherEnd);
      if (limit > location) result(a, location, limit - location);
      else result(a, 0, 0);
    },
  };
}
