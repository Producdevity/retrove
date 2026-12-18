import { Argument } from "../objc/host";
import type { FoundationContext } from "./host/types";

/** Deprecated key-value coding names and the methods that replaced them. */
const KEY_VALUE_ALIASES = [
  ["storedValueForKey:", "valueForKey:"],
  ["takeStoredValue:forKey:", "setValue:forKey:"],
  ["takeValue:forKey:", "setValue:forKey:"],
  ["takeValue:forKeyPath:", "setValue:forKeyPath:"],
  ["takeValuesFromDictionary:", "setValuesForKeysWithDictionary:"],
  ["valuesForKeys:", "dictionaryWithValuesForKeys:"],
  ["handleQueryWithUnboundKey:", "valueForUndefinedKey:"],
  ["handleTakeValue:forUnboundKey:", "setValue:forUndefinedKey:"],
  ["unableToSetNilForKey:", "setNilValueForKey:"],
] as const;
const AFFECTING_PREFIX = "keyPathsForValuesAffecting";
const argumentCount = (selector: string): number => selector.split(":").length - 1;

/** NSObject's archiving hooks and key-value class defaults, which subclasses override. */
export function installObjectCodingDefaults(ctx: FoundationContext): void {
  const { method, send, text } = ctx;
  for (const [alias, target] of KEY_VALUE_ALIASES)
    method("NSObject", false, alias, (self, args) =>
      send(
        self,
        target,
        Array.from({ length: argumentCount(target) }, (_, at) => args(at)),
      ),
    );
  method("NSObject", false, "classForCoder", (self) => send(self, "class"));
  method("NSObject", false, "classForKeyedArchiver", (self) => send(self, "classForCoder"));
  method("NSObject", false, "replacementObjectForCoder:", (self) => self);
  method("NSObject", false, "replacementObjectForKeyedArchiver:", (self, args) =>
    send(self, "replacementObjectForCoder:", [args(Argument.First)]),
  );
  method("NSObject", false, "awakeAfterUsingCoder:", (self) => self);
  method("NSObject", true, "classForKeyedUnarchiver", (self) => self);
  method("NSObject", true, "classFallbacksForKeyedArchiver", () => 0);
  method("NSObject", true, "accessInstanceVariablesDirectly", () => 1);
  method("NSObject", true, "useStoredAccessor", () => 1);
  method("NSObject", true, "keyPathsForValuesAffectingValueForKey:", (self, args) => {
    const key = text(args(Argument.First));
    const selector = `${AFFECTING_PREFIX}${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    if (key && ctx.lookup(ctx.read(self), selector)) return send(self, selector);
    return send(ctx.h.classPointer("NSSet"), "set");
  });
}
