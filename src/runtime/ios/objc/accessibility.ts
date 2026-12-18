import type { ObjcCore } from "./core";
import { Argument } from "./host";
import { splitTraits } from "./accessibility-traits";
import { setterName } from "./instance-values";
import type { Association } from "./root-object";

const ROOT = "NSObject";
const RETAIN = 1;
const TRAITS = "accessibilityTraits";
const TRAITS_HIGH = "accessibilityTraitsHigh";
const OBJECTS = [
  "accessibilityLabel",
  "accessibilityHint",
  "accessibilityValue",
  "accessibilityLanguage",
];

/** UIAccessibility's informal protocol. Nothing reads the values aloud; they are kept for the app. */
export function installAccessibility({ registry, root, ownership }: ObjcCore): void {
  const { method, selector } = registry;
  const values = (self: number) => {
    let map = root.associations.get(self);
    if (!map) root.associations.set(self, (map = new Map<number, Association>()));
    return map;
  };
  const stored = (self: number, name: string) =>
    root.associations.get(self)?.get(selector(name))?.value ?? 0;
  for (const name of OBJECTS) {
    method(ROOT, false, name, (self) => stored(self, name));
    method(ROOT, false, setterName(name), async (self, args) => {
      const value = args(Argument.First),
        old = stored(self, name);
      if (value) ownership.retain(value);
      values(self).set(selector(name), { value, policy: value ? RETAIN : 0 });
      if (old) await ownership.releaseFromHost(old);
    });
  }
  method(ROOT, false, "isAccessibilityElement", (self) => stored(self, "isAccessibilityElement"));
  method(ROOT, false, "setIsAccessibilityElement:", (self, args) => {
    values(self).set(selector("isAccessibilityElement"), {
      value: args(Argument.First),
      policy: 0,
    });
  });
  method(ROOT, false, "accessibilityTraits", (self) =>
    splitTraits(stored(self, TRAITS), stored(self, TRAITS_HIGH)),
  );
  method(ROOT, false, "setAccessibilityTraits:", (self, args) => {
    values(self).set(selector(TRAITS), { value: args(Argument.First), policy: 0 });
    values(self).set(selector(TRAITS_HIGH), { value: args(Argument.Second), policy: 0 });
  });
}
