import { Argument } from "../../objc/host";
import type { InputContext } from "./context";
import { previousCharacter } from "./units";

/** Reading, replacing and selecting text through ranges, and the insertion that keys perform. */
export function installEditingMethods(c: InputContext): void {
  const { method, target, positions, states, host } = c;
  const text = (pointer: number): string => (pointer ? host.text(pointer) : "");
  method("textInRange:", (self, args) => {
    const span = c.span(self, args(Argument.First));
    return span ? host.string(c.text(self).slice(span[0], span[1])) : 0;
  });
  method("selectedTextRange", (self) => {
    const [start, end] = c.selected(self);
    return positions.createRange(start, end);
  });
  method("setSelectedTextRange:", async (self, args) => {
    const pointer = args(Argument.First);
    const end = c.text(self).length;
    const span = pointer ? c.span(self, pointer) : ([end, end] as const);
    if (span) await target.select(self, span[0], span[1] - span[0]);
  });
  method("shouldChangeTextInRange:replacementText:", async (self, args) => {
    const span = c.span(self, args(Argument.First));
    if (!span) return 1;
    return Number(
      await target.allows(self, span[0], span[1] - span[0], text(args(Argument.Second))),
    );
  });
  method("replaceRange:withText:", async (self, args) => {
    const span = c.span(self, args(Argument.First));
    if (!span || !target.editable(self)) return;
    const replacement = text(args(Argument.Second));
    const [from, to] = c.selected(self);
    const shift = replacement.length - (span[1] - span[0]);
    const kept: readonly [number, number] =
      from >= span[1]
        ? [from + shift, to - from]
        : to <= span[0]
          ? [from, to - from]
          : [span[0] + replacement.length, 0];
    await target.replace(self, span[0], span[1] - span[0], replacement, kept);
    states.get(self).marked = undefined;
  });
  const insert = async (self: number, value: string): Promise<void> => {
    if (!target.editable(self)) return;
    const marked = c.marked(self);
    const [start, end] = c.selected(self);
    await target.replace(
      self,
      marked ? marked.start : start,
      marked ? marked.length : end - start,
      value,
    );
    states.get(self).marked = undefined;
  };
  method("insertText:", (self, args) => insert(self, text(args(Argument.First))));
  method("insertText:alternatives:style:", (self, args) =>
    insert(self, text(args(Argument.First))),
  );
  method("deleteBackward", async (self) => {
    if (!target.editable(self)) return;
    const [start, end] = c.selected(self);
    if (end > start) await target.replace(self, start, end - start, "");
    else if (start > 0) {
      const from = previousCharacter(c.text(self), start);
      await target.replace(self, from, start - from, "");
    }
    states.get(self).marked = undefined;
  });
}
