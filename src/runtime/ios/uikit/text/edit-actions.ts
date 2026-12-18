import { Argument } from "../../objc/host";
import { objectResult, type UIKitHost } from "../host";

const BACKSPACE = 1;

export interface EditTarget {
  text(self: number): string;
  /** Start and length of the selection, or the caret as a zero length. */
  selection(self: number): readonly [number, number];
  select(self: number, start: number, length: number): void;
  replace(self: number, start: number, length: number, text: string): Promise<void>;
  editable(self: number): boolean;
}
const WORD = /[\p{L}\p{N}_]+/gu;

/** The word around `caret`, or the nearest word that ends at it. */
export function wordRange(text: string, caret: number): [number, number] | undefined {
  for (const match of text.matchAll(WORD)) {
    const start = match.index,
      end = start + match[0].length;
    if (caret >= start && caret <= end) return [start, end - start];
  }
  return undefined;
}

/** cut:, copy:, paste:, delete:, select: and selectAll: on the selected text. */
export function installEditActions(host: UIKitHost, className: string, target: EditTarget): void {
  const board = async () =>
    objectResult(await host.send(host.hostClass("UIPasteboard", "NSObject"), "generalPasteboard"));
  const selected = (self: number) => {
    const [start, length] = target.selection(self);
    return { start, length, text: target.text(self).slice(start, start + length) };
  };
  const copy = async (self: number) => {
    const { text } = selected(self);
    if (!text) return false;
    await host.send(await board(), "setString:", [host.string(text)]);
    return true;
  };
  const remove = async (self: number) => {
    const { start, length } = selected(self);
    if (length && target.editable(self)) await target.replace(self, start, length, "");
  };
  host.method(className, false, "copy:", async (self) => {
    await copy(self);
  });
  host.method(className, false, "cut:", async (self) => {
    if (target.editable(self) && (await copy(self))) await remove(self);
  });
  host.method(className, false, "delete:", (self) => remove(self));
  host.method(className, false, "paste:", async (self) => {
    if (!target.editable(self)) return;
    const pointer = objectResult(await host.send(await board(), "string"));
    if (!pointer) return;
    const { start, length } = selected(self);
    await target.replace(self, start, length, host.text(pointer));
  });
  host.method(className, false, "selectAll:", (self) => {
    target.select(self, 0, target.text(self).length);
  });
  host.method(className, false, "select:", (self) => {
    const [start, length] = target.selection(self);
    const word = length ? [start, length] : wordRange(target.text(self), start);
    if (word && word[0] !== undefined && word[1] !== undefined)
      target.select(self, word[0], word[1]);
  });
}

/** UIKeyInput: insertText: replaces the selection, deleteBackward removes it or the character before the caret. */
export function installKeyInput(host: UIKitHost, className: string, target: EditTarget): void {
  host.method(className, false, "insertText:", async (self, args) => {
    const pointer = args(Argument.First);
    if (!pointer || !target.editable(self)) return;
    const [start, length] = target.selection(self);
    await target.replace(self, start, length, host.text(pointer));
  });
  host.method(className, false, "deleteBackward", async (self) => {
    if (!target.editable(self)) return;
    const [start, length] = target.selection(self);
    if (length) await target.replace(self, start, length, "");
    else if (start > 0) await target.replace(self, start - BACKSPACE, BACKSPACE, "");
  });
}
