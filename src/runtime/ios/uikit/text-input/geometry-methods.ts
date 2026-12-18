import { WORD_BYTES, floatBits, floatFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { objectResult, structureMethod } from "../host";
import type { InputContext } from "./context";
import type { Rect } from "./geometry";
import { nextCharacter, previousCharacter, type Span } from "./units";

const ZERO_RECT: Rect = [0, 0, 0, 0];

/** Rectangles and hit testing from the approximate layout of the text. */
export function installGeometryMethods(c: InputContext): void {
  const { host, positions } = c;
  const rect = (selector: string, body: (self: number, args: (index: number) => number) => Rect) =>
    host.structure(
      c.className,
      false,
      selector,
      structureMethod((self, args, destination) =>
        body(self, args).forEach((value, index) =>
          host.write(destination + index * WORD_BYTES, floatBits(value)),
        ),
      ),
    );
  rect("caretRectForPosition:", (self, args) => {
    const offset = c.offset(self, args(Argument.First));
    return offset === undefined ? ZERO_RECT : c.layout(self).caret(offset);
  });
  rect("firstRectForRange:", (self, args) => {
    const span = c.span(self, args(Argument.First));
    return span ? c.layout(self).first(span) : ZERO_RECT;
  });
  const point = (args: (index: number) => number, index: number): [number, number] => [
    floatFromBits(args(index)),
    floatFromBits(args(index + 1)),
  ];
  const closest = (self: number, args: (index: number) => number, span: Span): number =>
    c.layout(self).closest(point(args, Argument.First), span);
  const whole = (self: number): Span => [0, c.text(self).length];
  c.method("closestPositionToPoint:", (self, args) =>
    positions.create(closest(self, args, whole(self))),
  );
  c.method("closestPositionToPoint:withinRange:", (self, args) => {
    const span = c.span(self, args(Argument.Third));
    return span ? positions.create(closest(self, args, span)) : 0;
  });
  c.method("characterRangeAtPoint:", (self, args) => {
    const text = c.text(self);
    if (!text) return 0;
    const at = closest(self, args, whole(self));
    return at < text.length
      ? positions.createRange(at, nextCharacter(text, at))
      : positions.createRange(previousCharacter(text, at), at);
  });
  c.method("selectionRectsForRange:", async () =>
    objectResult(await host.send(host.hostClass("NSArray", "NSObject"), "array")),
  );
}
