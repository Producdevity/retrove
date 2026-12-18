import { ControlEvent } from "../control-actions";
import { installEditActions } from "../text/edit-actions";
import { TextNotification } from "../text/symbols";
import { TextClass, type TextBox, type TextInputTarget } from "../text-input";
import { accessoryWidth } from "./extras";
import { CLASS, type TextFieldHost, type TextFields } from "./state";

const SHOULD_CHANGE = "textField:shouldChangeCharactersInRange:replacementString:";
/** The page input draws a one point border when the field has one. */
const BORDER_WIDTH = 1;
const BORDER_SIDES = 2;

function fieldBox(host: TextFieldHost, fields: TextFields, self: number): TextBox {
  const value = fields.get(self);
  const [, , width, height] = host.view(self).bounds;
  const border = value.border ? BORDER_WIDTH : 0;
  const left = accessoryWidth(host, value.objects.leftView, value.leftViewMode, value.editing);
  const right = accessoryWidth(host, value.objects.rightView, value.rightViewMode, value.editing);
  return {
    font: host.font(value.font),
    origin: [left + border, 0],
    width: Math.max(0, width - left - right - BORDER_SIDES * border),
    height,
    wraps: false,
    alignment: value.alignment,
  };
}

/** Typing, key input and the text-input protocol of UITextField, on its text and page selection. */
export function installFieldInput(host: TextFieldHost, fields: TextFields): void {
  host.method(CLASS, false, "hasText", (self) => Number(fields.get(self).text.length > 0));
  const allows = (self: number, start: number, length: number, text: string) =>
    fields.allow(self, SHOULD_CHANGE, [start, length, host.string(text)]);
  const edit = async (self: number, from: number, length: number, text: string) => {
    if (!(await allows(self, from, length, text))) return false;
    const value = fields.get(self);
    value.text = value.text.slice(0, from) + text + value.text.slice(from + length);
    await host.dispatch(self, ControlEvent.EditingChanged);
    await fields.post(self, TextNotification.FieldDidChange);
    return true;
  };
  const select = (self: number, start: number, length: number) =>
    fields.selection?.set(self, start, start + length);
  const target: TextInputTarget = {
    kind: TextClass.Field,
    text: (self) => fields.get(self).text,
    selection: (self) => {
      const range = fields.selection?.get(self),
        { length } = fields.get(self).text;
      return range ? [range[0], range[1] - range[0]] : [length, 0];
    },
    select: (self, start, length) => {
      select(self, start, length);
      return Promise.resolve();
    },
    editable: (self) => host.enabled(self),
    allows,
    replace: async (self, start, length, text, selection) => {
      if (!(await edit(self, start, length, text))) return false;
      const [from, size] = selection ?? [start + text.length, 0];
      select(self, from, size);
      return true;
    },
    box: (self) => fieldBox(host, fields, self),
  };
  installEditActions(host, CLASS, {
    text: (self) => target.text(self),
    selection: (self) => target.selection(self),
    select,
    editable: (self) => target.editable(self),
    replace: async (self, start, length, text) => {
      await target.replace(self, start, length, text);
    },
  });
  host.input.attach(CLASS, target);
}
