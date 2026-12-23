import type { ObjcCore } from "./core";
import { WORD_BYTES } from "../abi/scalars";
import { structureMethod } from "../uikit/host";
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
  "accessibilityPath",
];
const FLAGS = [
  "isAccessibilityElement",
  "accessibilityElementsHidden",
  "accessibilityViewIsModal",
  "shouldGroupAccessibilityChildren",
];
/** Structures of CGFloats, by how many each holds. */
const STRUCTURES = { accessibilityFrame: 4, accessibilityActivationPoint: 2 } as const;
/** Assistive actions an object does not handle until the app overrides them. */
const UNHANDLED = [
  "accessibilityActivate",
  "accessibilityScroll:",
  "accessibilityPerformEscape",
  "accessibilityPerformMagicTap",
  "accessibilityElementIsFocused",
  "accessibilityElementCount",
  "accessibilityElementAtIndex:",
];
const NOTIFIED = [
  "accessibilityIncrement",
  "accessibilityDecrement",
  "accessibilityElementDidBecomeFocused",
  "accessibilityElementDidLoseFocus",
];
const NOT_FOUND = 0x7fff_ffff;

/** UIAccessibility's informal protocol. Nothing reads the values aloud; they are kept for the app. */
export function installAccessibility({ registry, root, ownership, memory }: ObjcCore): void {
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
  const word = (self: number, name: string, value: number) =>
    values(self).set(selector(name), { value, policy: 0 });
  for (const name of FLAGS) {
    method(ROOT, false, name, (self) => stored(self, name));
    method(ROOT, false, setterName(name), (self, args) => {
      word(self, name, args(Argument.First));
    });
  }
  for (const [name, words] of Object.entries(STRUCTURES)) {
    const part = (index: number) => `${name}.${index}`;
    method(
      ROOT,
      false,
      name,
      structureMethod((self, _args, out) => {
        for (let index = 0; index < words; index++)
          memory.write(out + index * WORD_BYTES, stored(self, part(index)));
      }),
    );
    method(ROOT, false, setterName(name), (self, args) => {
      for (let index = 0; index < words; index++) word(self, part(index), args(index));
    });
  }
  for (const name of UNHANDLED) method(ROOT, false, name, () => 0);
  for (const name of NOTIFIED) method(ROOT, false, name, () => undefined);
  method(ROOT, false, "indexOfAccessibilityElement:", () => NOT_FOUND);
  method(ROOT, false, "accessibilityTraits", (self) =>
    splitTraits(stored(self, TRAITS), stored(self, TRAITS_HIGH)),
  );
  method(ROOT, false, "setAccessibilityTraits:", (self, args) => {
    values(self).set(selector(TRAITS), { value: args(Argument.First), policy: 0 });
    values(self).set(selector(TRAITS_HIGH), { value: args(Argument.Second), policy: 0 });
  });
}
