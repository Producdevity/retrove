import { Argument } from "../objc/host";
import { WORD_BYTES, floatBits, floatFromBits } from "../abi/scalars";
import { structureMethod, type UIKitHost } from "./host";

const CLASS = "UITextView";
const INSET_WORDS = 4;
export interface TextViewTraits {
  selectable: boolean;
  capitalization: number;
  autocorrection: number;
  spellChecking: number;
  keyboardAppearance: number;
  secure: boolean;
  automaticReturn: boolean;
  selection: [number, number];
  inset: [number, number, number, number];
  objects: { inputView: number; inputAccessoryView: number };
}
/** iOS 7 insets the text 8 points from the sides. */
const DEFAULT_SIDE_INSET = 8;
export const newTraits = (): TextViewTraits => ({
  selectable: true,
  capitalization: 0,
  autocorrection: 0,
  spellChecking: 0,
  keyboardAppearance: 0,
  secure: false,
  automaticReturn: false,
  selection: [0, 0],
  inset: [0, DEFAULT_SIDE_INSET, 0, DEFAULT_SIDE_INSET],
  objects: { inputView: 0, inputAccessoryView: 0 },
});

/** Traits, selection, insets and input views that UITextView stores without a keyboard. */
export function installTextViewTraits(
  host: UIKitHost,
  traits: (self: number) => TextViewTraits,
  length: (self: number) => number,
): void {
  const method = host.method.bind(host, CLASS, false);
  for (const [getter, setter, key] of [
    ["autocapitalizationType", "setAutocapitalizationType:", "capitalization"],
    ["autocorrectionType", "setAutocorrectionType:", "autocorrection"],
    ["spellCheckingType", "setSpellCheckingType:", "spellChecking"],
    ["keyboardAppearance", "setKeyboardAppearance:", "keyboardAppearance"],
  ] as const) {
    method(getter, (self) => traits(self)[key]);
    method(setter, (self, args) => {
      traits(self)[key] = args(Argument.First);
    });
  }
  for (const [getter, setter, key] of [
    ["isSelectable", "setSelectable:", "selectable"],
    ["isSecureTextEntry", "setSecureTextEntry:", "secure"],
    ["enablesReturnKeyAutomatically", "setEnablesReturnKeyAutomatically:", "automaticReturn"],
  ] as const) {
    method(getter, (self) => Number(traits(self)[key]));
    method(setter, (self, args) => {
      traits(self)[key] = Boolean(args(Argument.First));
    });
  }
  for (const key of ["inputView", "inputAccessoryView"] as const) {
    method(key, (self) => traits(self).objects[key]);
    method(`set${key.charAt(0).toUpperCase()}${key.slice(1)}:`, async (self, args) => {
      const value = traits(self),
        old = value.objects[key];
      value.objects[key] = args(Argument.First) ? host.retain(args(Argument.First)) : 0;
      await host.release(old);
    });
  }
  host.structure(
    CLASS,
    false,
    "selectedRange",
    structureMethod((self, _args, destination) =>
      traits(self).selection.forEach((value, index) =>
        host.write(destination + index * WORD_BYTES, value),
      ),
    ),
  );
  method("setSelectedRange:", (self, args) => {
    const end = length(self),
      location = Math.min(args(Argument.First), end);
    traits(self).selection = [location, Math.min(args(Argument.Second), end - location)];
  });
  host.structure(
    CLASS,
    false,
    "textContainerInset",
    structureMethod((self, _args, destination) =>
      traits(self).inset.forEach((value, index) =>
        host.write(destination + index * WORD_BYTES, floatBits(value)),
      ),
    ),
  );
  method("setTextContainerInset:", (self, args) => {
    const [top = 0, left = 0, bottom = 0, right = 0] = Array.from(
      { length: INSET_WORDS },
      (_, index) => floatFromBits(args(index)),
    );
    traits(self).inset = [top, left, bottom, right];
  });
}
