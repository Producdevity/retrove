import type { CoreTextHost, HostRun } from "../../graphics/core-text/host";
import { WORD_BYTES } from "../abi/scalars";
import { isKind } from "./core";
import { constantString } from "./exported-data";
import type { Runtime } from "./objc";
import { pointerResult } from "./runtime-types";

const ATTRIBUTED = "NSAttributedString";
const FONT_KEY = "NSFont";
const COLOR_KEY = "CTForegroundColor";
const RANGE_BYTES = WORD_BYTES + WORD_BYTES;

/** CoreText's view of NSAttributedString: its text and the font and color of each run. */
export function coreTextHost({ core }: Pick<Runtime, "core">): CoreTextHost {
  const { memory, ownership, strings, messenger, guest, late } = core;
  const send = async (receiver: number, selector: string, args?: number[]) =>
    pointerResult(await messenger.send(receiver, selector, args));
  const fontKey = constantString(core, FONT_KEY),
    colorKey = constantString(core, COLOR_KEY);
  return {
    async attributed(pointer) {
      if (!pointer || !isKind(core, pointer, ATTRIBUTED)) return undefined;
      const text = strings.text(await send(pointer, "string"));
      const runs: HostRun[] = [],
        range = memory.zero(RANGE_BYTES);
      try {
        for (let index = 0; index < text.length;) {
          const attributes = await send(pointer, "attributesAtIndex:effectiveRange:", [
            index,
            range,
          ]);
          const start = memory.read(range),
            length = memory.read(range + WORD_BYTES);
          runs.push({
            start,
            length,
            font: attributes ? await send(attributes, "objectForKey:", [fontKey]) : 0,
            color: attributes ? await send(attributes, "objectForKey:", [colorKey]) : 0,
          });
          index = Math.max(index + 1, start + length);
        }
      } finally {
        guest.heap.free(range);
      }
      return { text, runs };
    },
    text: (pointer) =>
      pointer && isKind(core, pointer, "NSString") ? strings.text(pointer) : undefined,
    string: (text) => ownership.retain(strings.string(text)),
    array: (pointers) => late.input().array([...pointers]),
    release: (pointer) => void ownership.releaseFromHost(pointer),
  };
}
