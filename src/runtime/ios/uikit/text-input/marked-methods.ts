import { Argument } from "../../objc/host";
import { objectResult } from "../host";
import type { InputContext } from "./context";

/** Marked text: text inserted and kept marked until unmarked, replaced or the text changes. */
export function installMarkedMethods(c: InputContext): void {
  const { method, target, positions, states, host } = c;
  const mark = async (self: number, text: string, from: number, length: number) => {
    if (!target.editable(self)) return;
    const marked = c.marked(self);
    const [start, end] = c.selected(self);
    const at = marked ? marked.start : start;
    const replaced = marked ? marked.length : end - start;
    const location = Math.min(from, text.length);
    const inside: readonly [number, number] = [
      at + location,
      Math.min(length, text.length - location),
    ];
    if (!(await target.replace(self, at, replaced, text, inside))) return;
    states.get(self).marked = text
      ? { start: at, length: text.length, text: c.text(self) }
      : undefined;
  };
  const plain = (pointer: number): string => (pointer ? host.text(pointer) : "");
  method("setMarkedText:selectedRange:", (self, args) =>
    mark(self, plain(args(Argument.First)), args(Argument.Second), args(Argument.Third)),
  );
  method("setAttributedMarkedText:selectedRange:", async (self, args) => {
    const attributed = args(Argument.First);
    const text = attributed ? plain(objectResult(await host.send(attributed, "string"))) : "";
    await mark(self, text, args(Argument.Second), args(Argument.Third));
  });
  method("markedTextRange", (self) => {
    const marked = c.marked(self);
    return marked ? positions.createRange(marked.start, marked.start + marked.length) : 0;
  });
  method("unmarkText", (self) => {
    states.get(self).marked = undefined;
  });
}
