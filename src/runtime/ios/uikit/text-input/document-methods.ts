import { Argument } from "../../objc/host";
import { NOT_FOUND } from "../../foundation/index-paths";
import { ComparisonResult } from "./constants";
import type { InputContext } from "./context";
import { extend, farthest, move } from "./document";

/** Document positions and ranges: UITextInput's positions, offsets and character ranges. */
export function installDocumentMethods(c: InputContext): void {
  const { method, positions } = c;
  const place = (offset: number | undefined) =>
    offset === undefined ? 0 : positions.create(offset);
  method("beginningOfDocument", () => positions.create(0));
  method("endOfDocument", (self) => positions.create(c.text(self).length));
  method("positionFromPosition:offset:", (self, args) => {
    const from = c.offset(self, args(Argument.First));
    const to = from === undefined ? undefined : from + (args(Argument.Second) | 0);
    return place(to !== undefined && to >= 0 && to <= c.text(self).length ? to : undefined);
  });
  method("positionFromPosition:inDirection:offset:", (self, args) => {
    const from = c.offset(self, args(Argument.First));
    if (from === undefined) return 0;
    const direction = args(Argument.Second);
    return place(
      move(
        c.linesFor(self, direction),
        c.text(self).length,
        from,
        direction,
        args(Argument.Third) | 0,
      ),
    );
  });
  method("offsetFromPosition:toPosition:", (self, args) => {
    const from = c.offset(self, args(Argument.First));
    const to = c.offset(self, args(Argument.Second));
    return from === undefined || to === undefined ? 0 : to - from;
  });
  method("comparePosition:toPosition:", (self, args) => {
    const first = c.offset(self, args(Argument.First));
    const second = c.offset(self, args(Argument.Second));
    if (first === undefined || second === undefined) return ComparisonResult.Same;
    return Math.sign(first - second);
  });
  method("textRangeFromPosition:toPosition:", (self, args) => {
    const first = c.offset(self, args(Argument.First));
    const second = c.offset(self, args(Argument.Second));
    return first === undefined || second === undefined ? 0 : positions.createRange(first, second);
  });
  method("positionWithinRange:atCharacterOffset:", (self, args) => {
    const span = c.span(self, args(Argument.First));
    const offset = args(Argument.Second) | 0;
    if (!span || offset < 0 || span[0] + offset > span[1]) return 0;
    return positions.create(span[0] + offset);
  });
  method("positionWithinRange:farthestInDirection:", (self, args) => {
    const span = c.span(self, args(Argument.First));
    return place(span && farthest(span, args(Argument.Second)));
  });
  method("characterRangeByExtendingPosition:inDirection:", (self, args) => {
    const from = c.offset(self, args(Argument.First));
    const direction = args(Argument.Second);
    const range =
      from === undefined
        ? undefined
        : extend(c.layout(self).lines, c.text(self).length, from, direction);
    return range ? positions.createRange(range[0], range[1]) : 0;
  });
  method("characterOffsetOfPosition:withinRange:", (self, args) => {
    const at = c.offset(self, args(Argument.First));
    const span = c.span(self, args(Argument.Second));
    if (at === undefined || !span || at < span[0] || at > span[1]) return NOT_FOUND;
    return at - span[0];
  });
}
