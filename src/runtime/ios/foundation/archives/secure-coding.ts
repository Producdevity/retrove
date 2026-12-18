import { Argument, type FoundationHost } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";

const CODER = "NSCoder";
/** Classes that adopt NSSecureCoding in iOS 7 and that the archive bridges can decode. */
const SECURE_CLASSES = [
  "NSString",
  "NSNumber",
  "NSValue",
  "NSData",
  "NSDate",
  "NSArray",
  "NSDictionary",
  "NSSet",
  "NSURL",
  "NSNull",
  "NSError",
] as const;

export interface SecureCodingHost extends FoundationHost {
  hasClass(name: string): boolean;
  send(pointer: number, selector: string, args: number[]): Promise<number>;
  /** The name of the class object at `pointer`. */
  className(classPointer: number): string;
}

/** The keyed unarchiver's requiresSecureCoding flag. */
export interface SecureFlag {
  readonly className: string;
  get(self: number): boolean;
  set(self: number, value: boolean): void;
}

function allowedDescription(names: string[]): string {
  return `{(${names.map((name) => `\n    ${name}`).join(",")}\n)}`;
}

/** NSCoder's secure-decoding entry points, built on the subclass' decodeObjectForKey:. */
export function installSecureCoding(host: SecureCodingHost, flag: SecureFlag): void {
  host.hostClass(CODER, "NSObject");
  host.method(CODER, false, "requiresSecureCoding", () => 0);
  host.method(flag.className, false, "requiresSecureCoding", (self) => Number(flag.get(self)));
  host.method(flag.className, false, "setRequiresSecureCoding:", (self, args) => {
    flag.set(self, args(Argument.First) !== 0);
  });
  for (const name of SECURE_CLASSES) {
    if (host.hasClass(name)) host.method(name, true, "supportsSecureCoding", () => 1);
  }
  async function decode(self: number, classes: number[], key: number): Promise<number> {
    const object = await host.send(self, "decodeObjectForKey:", [key]);
    if (!object || !(await host.send(self, "requiresSecureCoding", []))) return object;
    for (const cls of classes) if (await host.send(object, "isKindOfClass:", [cls])) return object;
    const actual = host.className(await host.send(object, "class", []));
    const allowed = allowedDescription(classes.map((cls) => host.className(cls)));
    throw new GuestRaise(
      ExceptionName.InvalidUnarchiveOperation,
      `value for key '${host.text(key)}' was of unexpected class '${actual}'. Allowed classes are '${allowed}'.`,
    );
  }
  async function members(set: number): Promise<number[]> {
    if (!set) return [];
    const all = await host.send(set, "allObjects", []);
    const count = await host.send(all, "count", []);
    const result: number[] = [];
    for (let index = 0; index < count; index++)
      result.push(await host.send(all, "objectAtIndex:", [index]));
    return result;
  }
  host.method(CODER, false, "decodeObjectOfClass:forKey:", (self, args) =>
    decode(self, [args(Argument.First)], args(Argument.Second)),
  );
  host.method(CODER, false, "decodeObjectOfClasses:forKey:", async (self, args) =>
    decode(self, await members(args(Argument.First)), args(Argument.Second)),
  );
}
