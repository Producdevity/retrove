import { GeometryField, floatBits, floatFromBits } from "../../abi/scalars";
import { SYSTEM_FONT_SIZE } from "../fonts";
import { objectResult } from "../host";
import { FieldEditors } from "./editor";
import { installTextFieldExtras } from "./extras";
import { installFieldInput } from "./input";
import { CLASS, TextFields, type TextFieldHost } from "./state";
interface Host extends TextFieldHost {
  classNamed(name: string): number;
}
export function installTextFields(host: Host) {
  host.hostClass(CLASS, "UIControl");
  const fields = new TextFields(host),
    editors = new FieldEditors(fields);
  host.method(CLASS, false, "init", (self) => {
    fields.get(self);
    return self;
  });
  host.method(CLASS, false, "initWithFrame:", (self, args) => {
    fields.get(self);
    return host.setFrame(self, [
      floatFromBits(args(GeometryField.X)),
      floatFromBits(args(GeometryField.Y)),
      floatFromBits(args(GeometryField.Width)),
      floatFromBits(args(GeometryField.Height)),
    ]);
  });
  fields.selection = {
    get: (self) => {
      const node = editors.node(self);
      const start = node?.selectionStart,
        end = node?.selectionEnd;
      if (typeof start === "number" && typeof end === "number") return [start, end];
      return fields.get(self).selection;
    },
    set: (self, start, end) => {
      fields.get(self).selection = [start, end];
      const node = editors.node(self);
      if (!node) return;
      if (node.value !== fields.get(self).text) node.value = fields.get(self).text;
      node.setSelectionRange(start, end);
    },
  };
  installProperties(host, fields);
  installTextFieldExtras(host, fields);
  installFieldInput(host, fields);
  // The page's own input element draws the text, so an override's call to super adds nothing.
  for (const selector of ["drawTextInRect:", "drawPlaceholderInRect:"])
    host.method(CLASS, false, selector, () => undefined);
  host.method(CLASS, false, "isEditing", (self) => Number(fields.get(self).editing));
  host.method(CLASS, false, "canBecomeFirstResponder", (self) => Number(host.enabled(self)));
  host.method(CLASS, false, "becomeFirstResponder", (self) => {
    if (!host.enabled(self)) return 0;
    editors.render();
    const node = editors.node(self);
    node?.focus();
    return Number(Boolean(node) && host.document?.activeElement === node);
  });
  host.method(CLASS, false, "resignFirstResponder", (self) => {
    editors.node(self)?.blur();
    return 1;
  });
  host.method(CLASS, false, "isFirstResponder", (self) =>
    Number(Boolean(editors.node(self)) && host.document?.activeElement === editors.node(self)),
  );
  host.method(CLASS, false, "dealloc", async (self) => {
    editors.remove(self);
    await host.input.dispose(self);
    await fields.destroy(self);
  });
  return {
    pump: () => {
      const editing = editors.pump();
      if (editing) return editing.then(() => editors.render());
      editors.render();
      return undefined;
    },
    close: () => editors.close(),
  };
}

function installProperties(host: Host, fields: TextFields): void {
  for (const [getter, setter, key] of [
    ["text", "setText:", "text"],
    ["placeholder", "setPlaceholder:", "placeholder"],
  ] as const) {
    host.method(CLASS, false, getter, (self) => host.string(fields.get(self)[key]));
    host.method(CLASS, false, setter, (self, args) => {
      fields.get(self)[key] = args(0) ? host.text(args(0)) : "";
      if (key === "text") fields.get(self).selection = undefined;
    });
  }
  for (const [getter, setter, key] of [
    ["textAlignment", "setTextAlignment:", "alignment"],
    ["borderStyle", "setBorderStyle:", "border"],
    ["keyboardType", "setKeyboardType:", "keyboard"],
    ["returnKeyType", "setReturnKeyType:", "returnKey"],
    ["autocorrectionType", "setAutocorrectionType:", "autocorrection"],
    ["autocapitalizationType", "setAutocapitalizationType:", "capitalization"],
    ["delegate", "setDelegate:", "delegate"],
    ["minimumFontSize", "setMinimumFontSize:", "minimumFontSize"],
  ] as const) {
    host.method(CLASS, false, getter, (self) => fields.get(self)[key]);
    host.method(CLASS, false, setter, (self, args) => {
      fields.get(self)[key] = args(0);
    });
  }
  for (const [getter, setter, key] of [
    ["isSecureTextEntry", "setSecureTextEntry:", "secure"],
    ["adjustsFontSizeToFitWidth", "setAdjustsFontSizeToFitWidth:", "adjustsFontSize"],
    ["clearsOnBeginEditing", "setClearsOnBeginEditing:", "clearsOnBegin"],
    ["enablesReturnKeyAutomatically", "setEnablesReturnKeyAutomatically:", "automaticReturn"],
  ] as const) {
    host.method(CLASS, false, getter, (self) => Number(fields.get(self)[key]));
    host.method(CLASS, false, setter, (self, args) => {
      fields.get(self)[key] = Boolean(args(0));
    });
  }
  host.method(CLASS, false, "textColor", async (self) => {
    if (!fields.get(self).color)
      await fields.replace(
        self,
        "color",
        objectResult(await host.send(host.classNamed("UIColor"), "blackColor")),
      );
    return fields.get(self).color;
  });
  host.method(CLASS, false, "setTextColor:", (self, args) =>
    fields.replace(self, "color", args(0)),
  );
  host.method(CLASS, false, "setFont:", (self, args) => fields.replace(self, "font", args(0)));
  host.method(CLASS, false, "font", async (self) => {
    if (!fields.get(self).font)
      await fields.replace(
        self,
        "font",
        objectResult(
          await host.send(host.classNamed("UIFont"), "systemFontOfSize:", [
            floatBits(SYSTEM_FONT_SIZE),
          ]),
        ),
      );
    return fields.get(self).font;
  });
}
