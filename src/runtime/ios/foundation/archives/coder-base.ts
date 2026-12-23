import { WORD_BYTES } from "../../abi/scalars";
import { Argument, type FoundationHost } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import { NOT_FOUND } from "../host/constants";
import { isScalarCode, scalarSize, typeCode } from "./objc-types";

const CODER = "NSCoder";
const BASE_SYSTEM_VERSION = 1000;
const KEYED_SYSTEM_VERSION = 2000;
/** Methods only a concrete coder implements; NSCoder raises for them. */
const ABSTRACT_SELECTORS = [
  "encodeObject:",
  "encodeRootObject:",
  "encodeConditionalObject:",
  "encodeValueOfObjCType:at:",
  "encodeDataObject:",
  "encodeBytes:length:",
  "decodeObject",
  "decodeValueOfObjCType:at:",
  "decodeDataObject",
  "decodeBytesWithReturnedLength:",
  "containsValueForKey:",
  "versionForClassName:",
  "encodeObject:forKey:",
  "encodeConditionalObject:forKey:",
  "encodeBool:forKey:",
  "encodeInt:forKey:",
  "encodeInt32:forKey:",
  "encodeInt64:forKey:",
  "encodeInteger:forKey:",
  "encodeFloat:forKey:",
  "encodeDouble:forKey:",
  "encodeBytes:length:forKey:",
  "decodeObjectForKey:",
  "decodeBoolForKey:",
  "decodeIntForKey:",
  "decodeInt32ForKey:",
  "decodeInt64ForKey:",
  "decodeIntegerForKey:",
  "decodeFloatForKey:",
  "decodeDoubleForKey:",
  "decodeBytesForKey:returnedLength:",
] as const;

interface CoderHost extends FoundationHost {
  send(pointer: number, selector: string, args: number[]): Promise<number>;
  /** The name of the class object at `classPointer`. */
  className(classPointer: number): string;
  hasClass(name: string): boolean;
  classNamed(name: string): number;
}
export interface CoderBaseHost extends CoderHost {
  cString(pointer: number): string;
  /** A C string the caller frees again. */
  cStringOf(text: string): number;
  freeCString(pointer: number): void;
}

/** NSCoder's own behaviour: abstract methods raise, and the coder is not keyed. */
export function installCoderBase(host: CoderBaseHost): void {
  for (const selector of ABSTRACT_SELECTORS)
    host.method(CODER, false, selector, async (self) => {
      const concrete = host.className(await host.send(self, "class", []));
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        `*** -[${CODER} ${selector}] only defined for abstract class.  Define -[${concrete} ${selector}]!`,
      );
    });
  installRepeatedValues(host);
  host.method(CODER, false, "allowsKeyedCoding", () => 0);
  host.method(CODER, false, "systemVersion", () => BASE_SYSTEM_VERSION);
}
/** The methods NSCoder itself builds from the ones a concrete coder implements. */
function installRepeatedValues(host: CoderBaseHost): void {
  const size = (code: string): number => (isScalarCode(code) ? scalarSize(code) : WORD_BYTES);
  const each = (types: string, visit: (code: string, index: number) => Promise<unknown>) =>
    Array.from(types).reduce<Promise<unknown>>(
      (previous, code, index) => previous.then(() => visit(code, index)),
      Promise.resolve(),
    );
  /** Codes one value; the type string only has to live for the call. */
  const code = async (self: number, selector: string, type: string, at: number): Promise<void> => {
    const pointer = host.cStringOf(typeCode(type));
    try {
      await host.send(self, selector, [pointer, at]);
    } finally {
      host.freeCString(pointer);
    }
  };
  for (const [verb, single] of [
    ["encode", "encodeValueOfObjCType:at:"],
    ["decode", "decodeValueOfObjCType:at:"],
  ] as const) {
    host.method(CODER, false, `${verb}ArrayOfObjCType:count:at:`, async (self, args) => {
      const type = host.cString(args(Argument.First));
      const [count, start] = [args(Argument.Second), args(Argument.Third)];
      for (let index = 0; index < count; index++)
        await code(self, single, type, start + index * size(type));
    });
    host.method(CODER, false, `${verb}ValuesOfObjCTypes:`, async (self, args) => {
      const types = host.cString(args(Argument.First));
      await each(types, (type, index) => code(self, single, type, args(index + 1)));
    });
  }
  for (const selector of ["encodeBycopyObject:", "encodeByrefObject:"])
    host.method(CODER, false, selector, async (self, args) => {
      await host.send(self, "encodeObject:", [args(Argument.First)]);
    });
  host.method(CODER, false, "decodePropertyListForKey:", (self, args) =>
    host.send(self, "decodeObjectForKey:", [args(Argument.First)]),
  );
  // One zone holds every object, and only secure decoding names its classes.
  for (const selector of ["objectZone", "allowedClasses"])
    host.method(CODER, false, selector, () => 0);
  host.method(CODER, false, "setObjectZone:", () => undefined);
}
/** The version and system version of a keyed coder: the class version of a named class. */
export function installCoderVersions(host: CoderHost, className: string): void {
  host.method(className, false, "versionForClassName:", (_self, args) => {
    const name = args(Argument.First) ? host.text(args(Argument.First)) : "";
    return host.hasClass(name) ? host.send(host.classNamed(name), "version", []) : NOT_FOUND;
  });
  host.method(className, false, "systemVersion", () => KEYED_SYSTEM_VERSION);
}
