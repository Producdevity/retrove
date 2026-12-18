import { TextDirection } from "./constants";
import type { Span } from "./units";

/** Display lines as [start, end) offsets; soft-wrapped lines are contiguous. */
export type Lines = readonly Span[];

/** The index of the line that holds `offset`; at a soft wrap `earlier` picks the line before it. */
export function lineIndexAt(lines: Lines, offset: number, earlier: boolean): number {
  const holds = (line: Span) => line[0] <= offset && offset <= line[1];
  const index = earlier ? lines.findIndex(holds) : lines.findLastIndex(holds);
  return index < 0 ? Math.max(0, lines.length - 1) : index;
}

/** Logical lines, split at line feeds, with the feed outside the line. */
export function logicalLines(text: string): Lines {
  const lines: Span[] = [];
  let start = 0;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", start)) {
    lines.push([start, at]);
    start = at + 1;
  }
  lines.push([start, text.length]);
  return lines;
}

/** The offset `steps` away in a layout direction, or undefined when it leaves the document. */
export function move(
  lines: Lines,
  length: number,
  from: number,
  direction: number,
  steps: number,
): number | undefined {
  let target: number;
  switch (direction) {
    case TextDirection.Forward:
    case TextDirection.Right:
      target = from + steps;
      break;
    case TextDirection.Backward:
    case TextDirection.Left:
      target = from - steps;
      break;
    case TextDirection.Up:
    case TextDirection.Down: {
      const index = lineIndexAt(lines, from, true);
      const line = lines[direction === TextDirection.Up ? index - steps : index + steps];
      const column = from - (lines[index]?.[0] ?? 0);
      return line && Math.min(line[0] + column, line[1]);
    }
    default:
      return undefined;
  }
  return target >= 0 && target <= length ? target : undefined;
}

/** The range from `position` to the farthest extent in a layout direction. */
export function extend(
  lines: Lines,
  length: number,
  position: number,
  direction: number,
): Span | undefined {
  switch (direction) {
    case TextDirection.Left:
    case TextDirection.Backward:
      return [lines[lineIndexAt(lines, position, true)]?.[0] ?? 0, position];
    case TextDirection.Right:
    case TextDirection.Forward:
      return [position, lines[lineIndexAt(lines, position, false)]?.[1] ?? length];
    case TextDirection.Up:
      return [0, position];
    case TextDirection.Down:
      return [position, length];
    default:
      return undefined;
  }
}

/** The end of a range that lies farthest in a layout direction. */
export function farthest(range: Span, direction: number): number | undefined {
  switch (direction) {
    case TextDirection.Left:
    case TextDirection.Up:
    case TextDirection.Backward:
      return range[0];
    case TextDirection.Right:
    case TextDirection.Down:
    case TextDirection.Forward:
      return range[1];
    default:
      return undefined;
  }
}
