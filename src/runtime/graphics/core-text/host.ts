import type { Edges } from "../core-graphics/path-geometry";
import type { QuartzTable } from "../core-graphics/quartz-table";
import type { CGFont, TextCanvas, TextState } from "../core-graphics/text";
import type { InstalledFonts } from "../fonts/installed";
import type { TextMeasurer } from "../fonts/measure";
import type { Eventually } from "../../ios/libc/files/eventually";
import type { TabStop } from "../../ios/uikit/text/layout";
import type { WantedFace } from "../../ios/uikit/font-matching";
import type { Face } from "./faces";
import type { Rgba } from "./layout";
import type { ParagraphStyle } from "./paragraph";

export interface HostRun {
  readonly start: number;
  readonly length: number;
  /** The kCTFontAttributeName value, 0 when the run has none. */
  readonly font: number;
  /** The kCTForegroundColorAttributeName value, 0 when the run has none. */
  readonly color: number;
  /** The kCTParagraphStyleAttributeName value, 0 when the run has none. */
  readonly paragraph: number;
  /** The run's attributes, an owned NSDictionary (+1). */
  readonly attributes: number;
  /** The kCTRunDelegateAttributeName value, 0 when the run has none. */
  readonly delegate?: number;
  readonly kern?: number;
  /** A CTUnderlineStyle. */
  readonly underline?: number;
  readonly underlineColor?: number;
  /** In percent of the font size. */
  readonly strokeWidth?: number;
  readonly strokeColor?: number;
}
/** What CoreText needs of a UIFont, which it takes for a CTFont. */
export interface HostFont {
  readonly name: string;
  readonly size: number;
  readonly bold: boolean;
  readonly italic: boolean;
}
export interface WantedFont extends WantedFace {
  readonly size: number;
  readonly matrix: readonly number[];
  /** A file the app opened without registering it. */
  readonly opened?: Face | undefined;
}
export interface HostAttributed {
  readonly text: string;
  readonly runs: readonly HostRun[];
}
/** The Foundation side of CoreText: attributed strings in, strings and arrays out. */
export interface CoreTextHost {
  /** The text and attribute runs of an NSAttributedString; undefined for anything else. */
  attributed(pointer: number): Promise<HostAttributed | undefined>;
  /** The text of an NSString, undefined for any other object. */
  text(pointer: number): string | undefined;
  /** An owned NSString (+1). */
  string(text: string): number;
  /** An owned NSArray (+1) that retains each object. */
  array(pointers: readonly number[]): number;
  /** An owned CTFontManager error (+1) about the font at `url`, 0 for one without a file. */
  fontError(code: number, url: number): Promise<number>;
  retain(pointer: number): number;
  /** Comes later when the object's dealloc waits. */
  readonly release: (pointer: number) => Eventually<void>;
  /** A UIFont; undefined for any other object. */
  font(pointer: number): HostFont | undefined;
  /** A UIColor; undefined for any other object. */
  color(pointer: number): Rgba | undefined;
  /** An NSParagraphStyle in CTParagraphStyle values; undefined for any other object. */
  paragraph(pointer: number): HostParagraph | undefined;
  /** The stops in a CFArray of CTTextTab objects. */
  tabs(array: number): readonly TabStop[] | undefined;
  /** What a CTFontDescriptor asks for; undefined for any other object. */
  descriptor(pointer: number): WantedFont | undefined;
  /** The stops of a paragraph that sets none, as a CFArray that the caller does not own. */
  defaultTabs(): Promise<number>;
}
export interface HostParagraph {
  readonly style: ParagraphStyle;
  readonly tabs: readonly TabStop[] | undefined;
}
export interface CoreTextPlatform {
  readonly host: CoreTextHost;
  readonly memory: {
    allocate(bytes: number): number;
    free(pointer: number): void;
    read(pointer: number, length: number): Uint8Array;
    write(pointer: number, bytes: Uint8Array): void;
  };
  readonly measurer: TextMeasurer;
  /** The fonts the app declared or registered. */
  readonly installed: InstalledFonts;
  readonly graphicsFonts: QuartzTable<CGFont>;
  /** The bytes of a file; undefined when it cannot be read. */
  readFile(path: string): Promise<Uint8Array | undefined>;
  /** The path of a file URL, null for other URLs. */
  urlPath(url: number): Promise<string | null>;
  /** A CGColor as straight RGBA, undefined for any other pointer. */
  color(pointer: number): Rgba | undefined;
  /** The left, top, right and bottom of a CGPath's points. */
  pathBox(pointer: number): Edges | undefined;
  textState(context: number): TextState;
  paint(context: number, draw: (canvas: TextCanvas) => void): boolean;
}
