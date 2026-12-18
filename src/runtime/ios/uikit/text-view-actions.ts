import { objectResult } from "./host";
import type { LabelHost } from "./text-view";
import type { Fonts } from "./fonts";
import type { Labels } from "./label-state";
import { installEditActions, type EditTarget } from "./text/edit-actions";
import { TextNotification } from "./text/symbols";
import { LINE_FRAGMENT_PADDING, TextClass, type TextInputSystem } from "./text-input";
import type { TextInputTarget } from "./text-input";
import type { TextViewTraits } from "./text-view-traits";

const CLASS = "UITextView";
const SHOULD_CHANGE = "textView:shouldChangeTextInRange:replacementText:";
const PADDING_SIDES = 2;

export interface TextViewParts {
  traits: TextViewTraits;
  delegate: number;
  editable: boolean;
}

/** A text view as the text-input implementation sees it: edits go through the delegate hooks. */
function viewTarget(
  host: LabelHost,
  labels: Labels,
  fonts: Fonts,
  state: (self: number) => TextViewParts,
): { target: TextInputTarget; contentWidth: (self: number) => number } {
  const text = (self: number) => {
    const pointer = labels.get(self).text;
    return pointer ? host.text(pointer) : "";
  };
  const allows = async (self: number, start: number, length: number, replacement: string) => {
    const { delegate } = state(self);
    if (
      !delegate ||
      !(await host.send(delegate, "respondsToSelector:", [host.selector(SHOULD_CHANGE)]))
    )
      return true;
    return Boolean(
      await host.send(delegate, SHOULD_CHANGE, [self, start, length, host.string(replacement)]),
    );
  };
  const tell = async (self: number, selector: string) => {
    const { delegate } = state(self);
    if (delegate) await host.send(delegate, selector, [self], true);
  };
  /** Moves the selection; the delegate hears of it when it is not where it was. */
  const select = async (self: number, start: number, length: number) => {
    const { traits } = state(self);
    const [before, size] = traits.selection;
    traits.selection = [start, length];
    if (before !== start || size !== length) await tell(self, "textViewDidChangeSelection:");
  };
  const contentWidth = (self: number) => {
    const [, left, , right] = state(self).traits.inset;
    const [, , width] = host.view(self).bounds;
    return Math.max(0, width - left - right);
  };
  const target: TextInputTarget = {
    kind: TextClass.View,
    text,
    selection: (self) => state(self).traits.selection,
    select: (self, start, length) =>
      state(self).traits.selectable ? select(self, start, length) : Promise.resolve(),
    editable: (self) => state(self).editable,
    allows,
    replace: async (self, start, length, replacement, selection) => {
      if (!(await allows(self, start, length, replacement))) return false;
      const before = text(self);
      await labels.replace(
        self,
        "text",
        host.string(before.slice(0, start) + replacement + before.slice(start + length)),
      );
      const [from, size] = selection ?? [start + replacement.length, 0];
      await select(self, from, size);
      await tell(self, "textViewDidChange:");
      const center = objectResult(
        await host.send(host.hostClass("NSNotificationCenter", "NSObject"), "defaultCenter"),
      );
      await host.send(center, "postNotificationName:object:", [
        host.string(TextNotification.ViewDidChange),
        self,
      ]);
      return true;
    },
    box: (self) => {
      const [top, left] = state(self).traits.inset;
      const label = labels.get(self);
      return {
        font: fonts.get(label.font),
        origin: [left + LINE_FRAGMENT_PADDING, top],
        width: Math.max(0, contentWidth(self) - PADDING_SIDES * LINE_FRAGMENT_PADDING),
        wraps: true,
        alignment: label.alignment,
      };
    },
  };
  return { target, contentWidth };
}

/** The edit actions and text input of a text view: they change its text through the delegate hooks. */
export function installTextViewActions(
  host: LabelHost,
  labels: Labels,
  fonts: Fonts,
  state: (self: number) => TextViewParts,
  input: TextInputSystem,
): void {
  const { target, contentWidth } = viewTarget(host, labels, fonts, state);
  const edit: EditTarget = {
    text: (self) => target.text(self),
    selection: (self) => target.selection(self),
    select: (self, start, length) => {
      if (state(self).traits.selectable) state(self).traits.selection = [start, length];
    },
    editable: (self) => target.editable(self),
    replace: async (self, start, length, replacement) => {
      await target.replace(self, start, length, replacement);
    },
  };
  installEditActions(host, CLASS, edit);
  input.attach(CLASS, target, contentWidth);
}
