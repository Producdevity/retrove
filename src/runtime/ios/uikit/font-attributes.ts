import { FaceKey } from "./font-matching";

export const FONT_DESCRIPTOR = "UIFontDescriptor";
export const SymbolicTrait = { Italic: 1, Bold: 2 } as const;
export const DescriptorKey = {
  ...FaceKey,
  Size: "NSFontSizeAttribute",
  Matrix: "NSFontMatrixAttribute",
  TextStyle: "NSCTFontUIUsageAttribute",
  /** Ours: a file the app opened by itself. */
  Opened: "_openedFont",
} as const;
export const SYMBOLIC_TRAIT = "NSCTFontSymbolicTrait";
/** The iOS 7 point size and weight of each text style at the default content size. */
export const TEXT_STYLES: Readonly<Record<string, { size: number; bold: boolean }>> = {
  UICTFontTextStyleBody: { size: 17, bold: false },
  UICTFontTextStyleHeadline: { size: 17, bold: true },
  UICTFontTextStyleSubhead: { size: 15, bold: false },
  UICTFontTextStyleFootnote: { size: 13, bold: false },
  UICTFontTextStyleCaption1: { size: 12, bold: false },
  UICTFontTextStyleCaption2: { size: 11, bold: false },
};
export const IDENTITY_TRANSFORM = [1, 0, 0, 1, 0, 0] as const;
