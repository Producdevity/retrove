import type { HostMethod } from "../../objc/host";
import type { AttributedText, Attributes } from "./attributed-model";
import type { LinkedStrings } from "./linked-string";

export const ATTRIBUTED = "NSAttributedString";
export const MUTABLE_ATTRIBUTED = "NSMutableAttributedString";

/** What the selectors of attributed strings are built from. */
export interface AttributedTools {
  /** The text an instance itself stores. */
  readonly get: (self: number) => AttributedText;
  /** What a string says it holds, asking a subclass that keeps its own text; not to be changed. */
  readonly source: (pointer: number) => AttributedText | Promise<AttributedText>;
  readonly flush: (model: AttributedText) => Promise<void>;
  readonly method: (className: string, selector: string, body: HostMethod) => void;
  /** An autoreleased NSDictionary of attributes. */
  readonly dictionary: (attributes: Attributes) => Promise<number>;
  readonly readAttributes: (dictionary: number) => Promise<Attributes>;
  /** Raises NSRangeException for a range outside the text. */
  readonly checked: (model: AttributedText, location: number, length: number) => void;
  /** A new autoreleased instance with a copy of `source`. */
  readonly make: (className: string, source?: AttributedText) => number;
  readonly linked: LinkedStrings;
}
