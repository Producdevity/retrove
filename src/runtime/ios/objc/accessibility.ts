import type { ObjcCore } from "./core";
import { Argument } from "./host";
import { setterName } from "./instance-values";
import type { Association } from "./root-object";

const ROOT = "NSObject";
const RETAIN = 1;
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
  for (const [getter, setter] of [
    ["isAccessibilityElement", "setIsAccessibilityElement:"],
    ["accessibilityTraits", "setAccessibilityTraits:"],
  ] as const) {
    method(ROOT, false, getter, (self) => stored(self, getter));
    method(ROOT, false, setter, (self, args) => {
      values(self).set(selector(getter), { value: args(Argument.First), policy: 0 });
    });
  }
}
