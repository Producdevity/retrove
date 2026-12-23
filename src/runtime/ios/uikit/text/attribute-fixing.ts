import type { AttributedText } from "./attributed-model";
import { TextAttribute } from "./symbols";

export const ATTACHMENT_CHARACTER = "\ufffc";
const BREAK = /[\n\r\u2028\u2029]/;

/**
 * Drops attachments from other characters and gives every paragraph the style it starts with.
 * Returns the characters it looked at.
 */
export function fixAttributes(
  model: AttributedText,
  start: number,
  end: number,
): readonly [number, number] {
  for (let index = start; index < end; index++)
    if (
      model.text[index] !== ATTACHMENT_CHARACTER &&
      model.at(index)?.attributes.has(TextAttribute.Attachment)
    )
      model.remove(index, 1, TextAttribute.Attachment);
  let from = start;
  while (from > 0 && !BREAK.test(model.text[from - 1] ?? "")) from--;
  const first = from;
  while (from < end) {
    const found = model.text.slice(from).search(BREAK),
      next = found < 0 ? model.length : from + found + 1;
    const style = model.at(from)?.attributes.get(TextAttribute.ParagraphStyle);
    if (style === undefined) model.remove(from, next - from, TextAttribute.ParagraphStyle);
    else if (model.effectiveFor(from, TextAttribute.ParagraphStyle).end < next)
      model.add(from, next - from, new Map([[TextAttribute.ParagraphStyle, style]]));
    from = next;
  }
  return [first, Math.max(from, first)];
}
