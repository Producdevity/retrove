import { parseColor } from "./colors";
import {
  alignmentNamed,
  familyList,
  FONT_SIZES,
  verticalAlign,
  type ElementStyle,
} from "./html-styles";
import type { Attributes } from "./html-tokens";

export const BLOCK =
  /^(?:address|article|aside|blockquote|body|center|dd|div|dl|dt|fieldset|figure|footer|form|h[1-6]|header|hr|html|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul|menu|dir)$/u;
const HIDDEN = /^(?:head|style|script|title|template|noscript|textarea|select|option)$/u;
export const LIST = /^(?:ul|ol|menu|dir)$/u;
/** The sizes and margins of headings, in em. */
const HEADINGS: Readonly<Record<string, { readonly size: number; readonly space: number }>> = {
  h1: { size: 2, space: 0.67 },
  h2: { size: 1.5, space: 0.83 },
  h3: { size: 1.17, space: 1 },
  h4: { size: 1, space: 1.33 },
  h5: { size: 0.83, space: 1.67 },
  h6: { size: 0.67, space: 2.33 },
};
const QUOTE_INSET = 40;
const LARGER = 1.2;
const SMALLER = 1 / LARGER;
const BASE_FONT_SIZE = 3;
const LINK_COLOR = "#0000ee";
const MARK_COLOR = "yellow";
function fontTagSize(value: string): number | undefined {
  const [, sign, digits] = /^([+-]?)(\d+)$/u.exec(value.trim()) ?? [];
  if (!digits) return undefined;
  const step = Number(digits) * (sign === "-" ? -1 : 1),
    size = sign ? BASE_FONT_SIZE + step : step;
  return FONT_SIZES[Math.min(FONT_SIZES.length, Math.max(1, size)) - 1];
}
/** What a tag and its presentation attributes make of the inherited style. */
export function tagStyle(tag: string, attributes: Attributes, parent: ElementStyle): ElementStyle {
  const { text } = parent,
    { size } = text,
    style = { ...parent, before: 0, after: 0, block: BLOCK.test(tag), hidden: HIDDEN.test(tag) };
  const styled = (change: Partial<typeof text>) => ({ ...style, text: { ...text, ...change } });
  const heading = HEADINGS[tag];
  if (heading) {
    const large = size * heading.size;
    return { ...styled({ bold: true, size: large }), after: large * heading.space };
  }
  switch (tag) {
    case "b":
    case "strong":
    case "th":
      return styled({ bold: true });
    case "i":
    case "em":
    case "cite":
    case "var":
    case "dfn":
    case "address":
      return styled({ italic: true });
    case "u":
    case "ins":
      return styled({ underline: true });
    case "s":
    case "strike":
    case "del":
      return styled({ strike: true });
    case "small":
      return styled({ size: size * SMALLER });
    case "big":
      return styled({ size: size * LARGER });
    case "sub":
    case "sup":
      return {
        ...style,
        ...verticalAlign(tag === "sub" ? "sub" : "super", styled({ size: size * SMALLER }), parent),
      };
    case "code":
    case "kbd":
    case "samp":
    case "tt":
      return styled({ families: ["monospace"] });
    case "pre":
      return { ...styled({ families: ["monospace"] }), preserve: true, after: size };
    case "mark":
      return styled({ background: parseColor(MARK_COLOR) });
    case "a": {
      const link = attributes.get("href");
      return link ? styled({ link, underline: true, color: parseColor(LINK_COLOR) }) : style;
    }
    case "font":
      return styled({
        color: parseColor(attributes.get("color") ?? "") ?? text.color,
        size: fontTagSize(attributes.get("size") ?? "") ?? size,
        families: attributes.has("face") ? familyList(attributes.get("face") ?? "") : text.families,
      });
    case "center":
      return { ...style, alignment: alignmentNamed(tag) ?? style.alignment };
    case "p":
      return { ...style, after: size };
    case "blockquote":
      return { ...style, left: style.left + QUOTE_INSET, right: style.right + QUOTE_INSET };
    case "dd":
      return { ...style, left: style.left + QUOTE_INSET };
    default:
      return LIST.test(tag) ? { ...style, marker: attributes.get("type") ?? "" } : style;
  }
}
