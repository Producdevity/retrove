import { GeometryField, WORD_BYTES, floatBits, floatFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { ControlEvent } from "../control-actions";
import { objectResult, structureMethod } from "../host";
import { installEditActions } from "../text/edit-actions";
import { TextNotification } from "../text/symbols";
import { CLASS, OBJECT_KEYS, type TextFields, type TextFieldHost } from "./state";

const RECT_WORDS = 4;
const ATTRIBUTED_CLASS = "NSAttributedString";
export const ViewMode = { Never: 0, WhileEditing: 1, UnlessEditing: 2, Always: 3 } as const;

/** Whether a mode shows its accessory view while the field is, or is not, being edited. */
export function modeShows(mode: number, editing: boolean): boolean {
  if (mode === ViewMode.Always) return true;
  return mode === (editing ? ViewMode.WhileEditing : ViewMode.UnlessEditing);
}

/** The width an accessory view takes from the editable area. */
export function accessoryWidth(
  host: TextFieldHost,
  pointer: number,
  mode: number,
  editing: boolean,
): number {
  return pointer && modeShows(mode, editing) ? host.view(pointer).frame[GeometryField.Width] : 0;
}

async function applyModes(host: TextFieldHost, fields: TextFields, self: number): Promise<void> {
  const value = fields.get(self);
  for (const [key, mode] of [
    ["leftView", value.leftViewMode],
    ["rightView", value.rightViewMode],
  ] as const) {
    const view = value.objects[key];
    if (view) await host.send(view, "setHidden:", [Number(!modeShows(mode, value.editing))]);
  }
}
export const refreshModes = applyModes;

/** Editing state, accessory views, traits and the text-input conveniences of UITextField. */
export function installTextFieldExtras(host: TextFieldHost, fields: TextFields): void {
  for (const [getter, setter, key] of [
    ["clearButtonMode", "setClearButtonMode:", "clearButtonMode"],
    ["keyboardAppearance", "setKeyboardAppearance:", "keyboardAppearance"],
    ["spellCheckingType", "setSpellCheckingType:", "spellChecking"],
  ] as const) {
    host.method(CLASS, false, getter, (self) => fields.get(self)[key]);
    host.method(CLASS, false, setter, (self, args) => {
      fields.get(self)[key] = args(Argument.First);
    });
  }
  for (const [getter, setter, key] of [
    ["leftViewMode", "setLeftViewMode:", "leftViewMode"],
    ["rightViewMode", "setRightViewMode:", "rightViewMode"],
  ] as const) {
    host.method(CLASS, false, getter, (self) => fields.get(self)[key]);
    host.method(CLASS, false, setter, (self, args) => {
      fields.get(self)[key] = args(Argument.First);
      return applyModes(host, fields, self);
    });
  }
  for (const key of OBJECT_KEYS) {
    const name = key.charAt(0).toUpperCase() + key.slice(1);
    host.method(CLASS, false, key, (self) => fields.get(self).objects[key]);
    host.method(CLASS, false, `set${name}:`, async (self, args) => {
      const value = fields.get(self),
        old = value.objects[key],
        next = args(Argument.First);
      if (old === next) return;
      value.objects[key] = next ? host.retain(next) : 0;
      if (key === "leftView" || key === "rightView") {
        if (old) await host.send(old, "removeFromSuperview");
        if (next) await host.send(self, "addSubview:", [next]);
        await applyModes(host, fields, self);
      }
      await host.release(old);
    });
  }
  installAttributedText(host, fields);
  installRects(host, fields);
  installInput(host, fields);
}

function installAttributedText(host: TextFieldHost, fields: TextFields): void {
  const plain = async (pointer: number): Promise<string> =>
    pointer ? host.text(objectResult(await host.send(pointer, "string"))) : "";
  const attributed = async (text: string): Promise<number> => {
    const klass = host.hostClass(ATTRIBUTED_CLASS, "NSObject");
    const instance = objectResult(await host.send(klass, "alloc"));
    return host.autorelease(
      objectResult(await host.send(instance, "initWithString:", [host.string(text)])),
    );
  };
  host.method(CLASS, false, "attributedText", async (self) => {
    const value = fields.get(self);
    return (await plain(value.objects.attributedText)) === value.text
      ? value.objects.attributedText
      : attributed(value.text);
  });
  host.method(CLASS, false, "setAttributedText:", async (self, args) => {
    const value = fields.get(self);
    const old = value.objects.attributedText,
      next = args(Argument.First);
    value.text = await plain(next);
    value.objects.attributedText = next ? host.retain(next) : 0;
    await host.release(old);
  });
  host.method(CLASS, false, "attributedPlaceholder", async (self) => {
    const value = fields.get(self);
    return value.objects.attributedPlaceholder || attributed(value.placeholder);
  });
  host.method(CLASS, false, "setAttributedPlaceholder:", async (self, args) => {
    const value = fields.get(self);
    const old = value.objects.attributedPlaceholder,
      next = args(Argument.First);
    value.placeholder = await plain(next);
    value.objects.attributedPlaceholder = next ? host.retain(next) : 0;
    await host.release(old);
  });
}

function installRects(host: TextFieldHost, fields: TextFields): void {
  const rect = (selector: string, make: (self: number, bounds: number[]) => number[]) =>
    host.structure(
      CLASS,
      false,
      selector,
      structureMethod((self, args, destination) => {
        const bounds = Array.from({ length: RECT_WORDS }, (_, index) => floatFromBits(args(index)));
        make(self, bounds).forEach((value, index) =>
          host.write(destination + index * WORD_BYTES, floatBits(value)),
        );
      }),
    );
  for (const selector of [
    "textRectForBounds:",
    "editingRectForBounds:",
    "placeholderRectForBounds:",
    "borderRectForBounds:",
  ])
    rect(selector, (_self, bounds) => bounds);
  const none: number[] = Array<number>(RECT_WORDS).fill(0);
  rect("clearButtonRectForBounds:", () => none);
  for (const [selector, key, right] of [
    ["leftViewRectForBounds:", "leftView", false],
    ["rightViewRectForBounds:", "rightView", true],
  ] as const)
    rect(selector, (self, [bx = 0, by = 0, bw = 0, bh = 0]) => {
      const value = fields.get(self),
        view = value.objects[key];
      if (!view) return none;
      const wide = host.view(view).frame[GeometryField.Width];
      return [right ? bx + bw - wide : bx, by, wide, bh];
    });
}

function installInput(host: TextFieldHost, fields: TextFields): void {
  host.method(CLASS, false, "hasText", (self) => Number(fields.get(self).text.length > 0));
  const edit = async (self: number, from: number, length: number, text: string) => {
    const value = fields.get(self);
    const replacement = host.string(text);
    if (
      !(await fields.allow(self, "textField:shouldChangeCharactersInRange:replacementString:", [
        from,
        length,
        replacement,
      ]))
    )
      return;
    value.text = value.text.slice(0, from) + text + value.text.slice(from + length);
    await host.dispatch(self, ControlEvent.EditingChanged);
    await fields.post(self, TextNotification.FieldDidChange);
  };
  host.method(CLASS, false, "insertText:", (self, args) =>
    edit(self, fields.get(self).text.length, 0, host.text(args(Argument.First))),
  );
  installEditActions(host, CLASS, {
    text: (self) => fields.get(self).text,
    selection: (self) => {
      const range = fields.selection?.get(self),
        { length } = fields.get(self).text;
      return range ? [range[0], range[1] - range[0]] : [length, 0];
    },
    select: (self, start, length) => fields.selection?.set(self, start, start + length),
    editable: (self) => host.enabled(self),
    replace: async (self, start, length, text) => {
      await edit(self, start, length, text);
      fields.selection?.set(self, start + text.length, start + text.length);
    },
  });
  host.method(CLASS, false, "deleteBackward", (self) => {
    const { text } = fields.get(self);
    const last = Array.from(text).pop();
    return last ? edit(self, text.length - last.length, last.length, "") : undefined;
  });
}
