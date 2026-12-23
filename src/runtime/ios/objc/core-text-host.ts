import type { CoreTextHost, HostRun } from "../../graphics/core-text/host";
import { floatFromBits } from "../abi/scalars";
import { isBold, isItalic } from "../uikit/font-catalog";
import type { Attributes } from "../uikit/text/attributed-model";
import { TextAttribute } from "../uikit/text/symbols";
import { DEFAULT_STOPS } from "../uikit/text/tab-stop-property";
import { coreTextParagraph } from "./core-text-paragraph";
import { isKind } from "./core";
import type { Runtime } from "./objc";
import { pointerResult } from "./runtime-types";

const ATTRIBUTED = "NSAttributedString";
/** The attribute names CoreText does not share with UIKit. */
const Key = {
  Font: TextAttribute.Font,
  Color: "CTForegroundColor",
  Delegate: "CTRunDelegate",
  StrokeColor: "CTStrokeColor",
  UnderlineColor: "CTUnderlineColor",
} as const;
const FONT_ERROR_DOMAIN = "com.apple.CoreText.CTFontManagerErrorDomain";
const FONT_ERROR_URLS = "CTFontManagerErrorFontURLs";

/** CoreText's view of NSAttributedString: its text and the font and color of each run. */
export function coreTextHost({ core }: Pick<Runtime, "core">): CoreTextHost {
  const { ownership, strings, messenger, late, registry } = core;
  const send = async (receiver: number, selector: string, args?: number[]) =>
    pointerResult(await messenger.send(receiver, selector, args));
  /** The attribute values of a run; the dictionary keeps them alive. */
  const readRun = async (found: Attributes): Promise<Omit<HostRun, "start" | "length">> => {
    const at = (name: string) => found.get(name) ?? 0;
    const number = async (name: string): Promise<number> =>
      at(name) ? floatFromBits(await send(at(name), "floatValue")) : 0;
    return {
      font: at(Key.Font),
      color: at(Key.Color) || at(TextAttribute.ForegroundColor),
      paragraph: at(TextAttribute.ParagraphStyle),
      delegate: at(Key.Delegate),
      kern: await number(TextAttribute.Kern),
      underline: await number(TextAttribute.UnderlineStyle),
      underlineColor: at(Key.UnderlineColor) || at(TextAttribute.UnderlineColor),
      strokeWidth: await number(TextAttribute.StrokeWidth),
      strokeColor: at(Key.StrokeColor) || at(TextAttribute.StrokeColor),
      attributes: ownership.retain(
        await late.input().text.strings.tools.dictionary(new Map(found)),
      ),
    };
  };
  return {
    async attributed(pointer) {
      if (!pointer || !isKind(core, pointer, ATTRIBUTED)) return undefined;
      const model = await late.input().text.strings.source(pointer);
      const runs: HostRun[] = [];
      let start = 0;
      for (const { length, attributes } of [...(model?.runs ?? [])]) {
        runs.push({ start, length, ...(await readRun(attributes)) });
        start += length;
      }
      return { text: model?.text ?? "", runs };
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
    retain: (pointer) => ownership.retain(pointer),
    release: (pointer) => void ownership.releaseFromHost(pointer),
    font(pointer) {
      const { fonts } = late.input();
      if (!pointer || !fonts.has(pointer)) return undefined;
      const font = fonts.get(pointer);
      return { name: font.name, size: font.size, bold: isBold(font), italic: isItalic(font) };
    },
    color: (pointer) =>
      pointer && isKind(core, pointer, "UIColor") ? late.input().colors.rgba(pointer) : undefined,
    paragraph(pointer) {
      if (!pointer || !isKind(core, pointer, "NSParagraphStyle")) return undefined;
      const values = late.input().text.styles.paragraph(pointer);
      return values && coreTextParagraph(values);
    },
    tabs: (array) => late.input().text.styles.parts.tabs?.(array),
    descriptor(pointer) {
      const { descriptors } = late.input().fonts;
      return descriptors.has(pointer) ? descriptors.get(pointer) : undefined;
    },
    defaultTabs: async () =>
      send((await late.bindings.classNamed?.("NSTextTab")) ?? 0, DEFAULT_STOPS),
  };
}
