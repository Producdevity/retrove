import type { HostParagraph } from "../../graphics/core-text/host";
import { Alignment, Specifier } from "../../graphics/core-text/paragraph";
import type { ParagraphValues } from "../uikit/text/styles";
import { TextAlignment } from "../uikit/text-layout";

/** NSTextAlignment and CTTextAlignment swap the center and the right. */
export const CORE_TEXT_ALIGNMENTS: ReadonlyMap<number, number> = new Map([
  [TextAlignment.Center, Alignment.Center],
  [TextAlignment.Right, Alignment.Right],
]);

/** An NSParagraphStyle in the values of a CTParagraphStyle. */
export function coreTextParagraph(values: ParagraphValues): HostParagraph {
  const { layout } = values;
  return {
    style: new Map<number, number>([
      [Specifier.Alignment, CORE_TEXT_ALIGNMENTS.get(values.alignment) ?? values.alignment],
      [Specifier.LineBreakMode, values.lineBreakMode],
      [Specifier.LineSpacing, values.lineSpacing],
      [Specifier.MinimumLineHeight, values.minimumLineHeight],
      [Specifier.MaximumLineHeight, values.maximumLineHeight],
      [Specifier.FirstLineHeadIndent, layout.firstIndent],
      [Specifier.HeadIndent, layout.headIndent],
      [Specifier.TailIndent, layout.tailIndent],
      [Specifier.LineHeightMultiple, layout.heightMultiple],
      [Specifier.ParagraphSpacingBefore, layout.before],
      [Specifier.ParagraphSpacing, layout.after],
      [Specifier.DefaultTabInterval, layout.tabInterval],
    ]),
    tabs: layout.tabs,
  };
}
