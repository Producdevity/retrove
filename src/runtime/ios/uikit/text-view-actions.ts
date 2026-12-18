import { objectResult } from "./host";
import type { LabelHost } from "./text-view";
import type { Labels } from "./label-state";
import { installEditActions, installKeyInput, type EditTarget } from "./text/edit-actions";
import { TextNotification } from "./text/symbols";
import type { TextViewTraits } from "./text-view-traits";

const CLASS = "UITextView";

export interface TextViewParts {
  traits: TextViewTraits;
  delegate: number;
  editable: boolean;
}

/** The edit actions of a text view: they change its text through the delegate hooks. */
export function installTextViewActions(
  host: LabelHost,
  labels: Labels,
  state: (self: number) => TextViewParts,
): void {
  const text = (self: number) => {
    const pointer = labels.get(self).text;
    return pointer ? host.text(pointer) : "";
  };
  const allows = async (self: number, start: number, length: number, replacement: string) => {
    const { delegate } = state(self),
      selector = "textView:shouldChangeTextInRange:replacementText:";
    if (!delegate || !(await host.send(delegate, "respondsToSelector:", [host.selector(selector)])))
      return true;
    return Boolean(
      await host.send(delegate, selector, [self, start, length, host.string(replacement)]),
    );
  };
  const target: EditTarget = {
    text,
    selection: (self) => state(self).traits.selection,
    select: (self, start, length) => {
      if (state(self).traits.selectable) state(self).traits.selection = [start, length];
    },
    editable: (self) => state(self).editable,
    replace: async (self, start, length, replacement) => {
      if (!(await allows(self, start, length, replacement))) return;
      const before = text(self);
      await labels.replace(
        self,
        "text",
        host.string(before.slice(0, start) + replacement + before.slice(start + length)),
      );
      const caret = start + replacement.length;
      state(self).traits.selection = [caret, 0];
      const { delegate } = state(self);
      if (delegate) await host.send(delegate, "textViewDidChange:", [self], true);
      const center = objectResult(
        await host.send(host.hostClass("NSNotificationCenter", "NSObject"), "defaultCenter"),
      );
      await host.send(center, "postNotificationName:object:", [
        host.string(TextNotification.ViewDidChange),
        self,
      ]);
    },
  };
  installEditActions(host, CLASS, target);
  installKeyInput(host, CLASS, target);
}
