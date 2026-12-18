import { Argument, type FoundationHost } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import { NOT_FOUND } from "../host/constants";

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
] as const;

interface CoderHost extends FoundationHost {
  send(pointer: number, selector: string, args: number[]): Promise<number>;
  /** The name of the class object at `classPointer`. */
  className(classPointer: number): string;
  hasClass(name: string): boolean;
  classNamed(name: string): number;
}

/** NSCoder's own behaviour: abstract methods raise, and the coder is not keyed. */
export function installCoderBase(host: CoderHost): void {
  for (const selector of ABSTRACT_SELECTORS)
    host.method(CODER, false, selector, async (self) => {
      const concrete = host.className(await host.send(self, "class", []));
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        `*** -[${CODER} ${selector}] only defined for abstract class.  Define -[${concrete} ${selector}]!`,
      );
    });
  host.method(CODER, false, "allowsKeyedCoding", () => 0);
  host.method(CODER, false, "systemVersion", () => BASE_SYSTEM_VERSION);
}
/** The version and system version of a keyed coder: the class version of a named class. */
export function installCoderVersions(host: CoderHost, className: string): void {
  host.method(className, false, "versionForClassName:", (_self, args) => {
    const name = args(Argument.First) ? host.text(args(Argument.First)) : "";
    return host.hasClass(name) ? host.send(host.classNamed(name), "version", []) : NOT_FOUND;
  });
  host.method(className, false, "systemVersion", () => KEYED_SYSTEM_VERSION);
}
