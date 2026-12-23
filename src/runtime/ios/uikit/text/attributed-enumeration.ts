import { Argument } from "../../objc/host";
import type { AttributedHost } from "./attributed-host";
import { ATTRIBUTED, type AttributedTools } from "./attributed-tools";

/** NSAttributedStringEnumerationReverse; the ranges are always the longest ones. */
const REVERSE = 2;
const BOOL_MASK = 0xff;
interface Stretch {
  /** An attribute's value, or a dictionary of all of them. */
  readonly value: number;
  readonly start: number;
  readonly length: number;
}

function stretches(
  start: number,
  end: number,
  at: (index: number) => { value: number; end: number },
): Stretch[] {
  const found: Stretch[] = [];
  for (let index = start; index < end;) {
    const here = at(index),
      next = Math.min(end, Math.max(index + 1, here.end));
    found.push({ value: here.value, start: index, length: next - index });
    index = next;
  }
  return found;
}

/** Visiting the runs of an attributed string with a block. */
export function installEnumeration(host: AttributedHost, tools: AttributedTools): void {
  const { source, checked, dictionary, method } = tools;
  /** The block may change the string, so what it is given is held until the end. */
  const visit = async (found: Stretch[], options: number, block: number): Promise<void> => {
    for (const { value } of found) host.retain(value);
    try {
      await host.withWords(1, async (stop) => {
        for (const { value, start, length } of options & REVERSE ? found.toReversed() : found) {
          await host.callBlock(block, [value, start, length, stop]);
          if (host.read(stop) & BOOL_MASK) return;
        }
      });
    } finally {
      for (const { value } of found) await host.release(value);
    }
  };
  method(ATTRIBUTED, "enumerateAttribute:inRange:options:usingBlock:", async (self, args) => {
    const model = await source(self),
      name = host.text(args(Argument.First)),
      start = args(Argument.Second),
      length = args(Argument.Third);
    checked(model, start, length);
    const found = stretches(start, start + length, (index) => {
      const { value = 0, end } = model.effectiveFor(index, name);
      return { value, end };
    });
    await visit(found, args(Argument.Fourth), args(Argument.Fifth));
  });
  method(ATTRIBUTED, "enumerateAttributesInRange:options:usingBlock:", async (self, args) => {
    const model = await source(self),
      start = args(Argument.First),
      length = args(Argument.Second);
    checked(model, start, length);
    const found: Stretch[] = [];
    let from = 0;
    for (const run of [...model.runs]) {
      const first = Math.max(from, start),
        last = Math.min(from + run.length, start + length);
      if (first < last)
        found.push({
          value: await dictionary(run.attributes),
          ...{ start: first, length: last - first },
        });
      from += run.length;
    }
    await visit(found, args(Argument.Third), args(Argument.Fourth));
  });
}
