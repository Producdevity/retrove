export const TextInputClass = {
  Position: "UITextPosition",
  Range: "UITextRange",
  ConcretePosition: "RetroveTextPosition",
  ConcreteRange: "RetroveTextRange",
  Tokenizer: "UITextInputStringTokenizer",
} as const;

/** UITextStorageDirection and UITextLayoutDirection share one integer space (UITextDirection). */
export const TextDirection = {
  Forward: 0,
  Backward: 1,
  Right: 2,
  Left: 3,
  Up: 4,
  Down: 5,
} as const;

export const TextGranularity = {
  Character: 0,
  Word: 1,
  Sentence: 2,
  Paragraph: 3,
  Line: 4,
  Document: 5,
} as const;

export const WritingDirection = { Natural: -1, LeftToRight: 0, RightToLeft: 1 } as const;
export const ComparisonResult = { Ascending: -1, Same: 0, Descending: 1 } as const;
export const SelectionAffinity = { Forward: 0, Backward: 1 } as const;

export const TextClass = { Field: "UITextField", View: "UITextView" } as const;
export type TextKind = (typeof TextClass)[keyof typeof TextClass];

/** The caret UIKit draws is two points wide. */
export const CARET_WIDTH = 2;
/** NSTextContainer's default padding at either end of a line. */
export const LINE_FRAGMENT_PADDING = 5;
export const RECT_WORDS = 4;
export const POINT_WORDS = 2;
export const HIGH_SURROGATE_MIN = 0xd800;
export const HIGH_SURROGATE_MAX = 0xdbff;
export const LOW_SURROGATE_MIN = 0xdc00;
export const LOW_SURROGATE_MAX = 0xdfff;

export function isForward(direction: number): boolean {
  return (
    direction === TextDirection.Forward ||
    direction === TextDirection.Right ||
    direction === TextDirection.Down
  );
}
