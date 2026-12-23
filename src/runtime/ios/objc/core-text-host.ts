import type { CoreTextHost, HostRun } from "../../graphics/core-text/host";
import { WORD_BYTES } from "../abi/scalars";
import { isKind } from "./core";
import { constantString } from "./exported-data";
import type { Runtime } from "./objc";
import { pointerResult } from "./runtime-types";

const ATTRIBUTED = "NSAttributedString";
const FONT_KEY = "NSFont";
const COLOR_KEY = "CTForegroundColor";
const PARAGRAPH_KEY = "NSParagraphStyle";
const FONT_ERROR_DOMAIN = "com.apple.CoreText.CTFontManagerErrorDomain";
const FONT_ERROR_URLS = "CTFontManagerErrorFontURLs";
const RANGE_BYTES = WORD_BYTES + WORD_BYTES;

/** CoreText's view of NSAttributedString: its text and the font and color of each run. */
export function coreTextHost({ core }: Pick<Runtime, "core">): CoreTextHost {
  const { memory, ownership, strings, messenger, guest, late, registry } = core;
  const send = async (receiver: number, selector: string, args?: number[]) =>
    pointerResult(await messenger.send(receiver, selector, args));
  const fontKey = constantString(core, FONT_KEY),
    colorKey = constantString(core, COLOR_KEY),
    paragraphKey = constantString(core, PARAGRAPH_KEY);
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
          const value = (key: number) =>
            attributes ? send(attributes, "objectForKey:", [key]) : 0;
          const start = memory.read(range),
            length = memory.read(range + WORD_BYTES);
          runs.push({
            start,
            length,
            font: await value(fontKey),
            color: await value(colorKey),
            paragraph: await value(paragraphKey),
            attributes: attributes ? ownership.retain(attributes) : 0,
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
    async fontError(code, url) {
      const info = url
        ? late
            .foundation()
            .dictionary(registry.names.get("NSDictionary") ?? 0, [
              [strings.string(FONT_ERROR_URLS), ownership.autorelease(late.input().array([url]))],
            ])
        : 0;
      const error = await send(
        registry.names.get("NSError") ?? 0,
        "errorWithDomain:code:userInfo:",
        [strings.string(FONT_ERROR_DOMAIN), code, info],
      );
      if (info) await ownership.releaseFromHost(info);
      return ownership.retain(error);
    },
    release: (pointer) => void ownership.releaseFromHost(pointer),
  };
}
