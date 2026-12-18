import type { Edges } from "../core-graphics/path-geometry";
import type { TextCanvas, TextState } from "../core-graphics/text";
import type { Measure, Rgba } from "./layout";

export interface HostRun {
  readonly start: number;
  readonly length: number;
  /** The kCTFontAttributeName value, 0 when the run has none. */
  readonly font: number;
  /** The kCTForegroundColorAttributeName value, 0 when the run has none. */
  readonly color: number;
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
  release(pointer: number): void;
}
export interface CoreTextPlatform {
  readonly host: CoreTextHost;
  readonly memory: {
    allocate(bytes: number): number;
    free(pointer: number): void;
    write(pointer: number, bytes: Uint8Array): void;
  };
  readonly measure: Measure;
  /** A CGColor as straight RGBA, undefined for any other pointer. */
  color(pointer: number): Rgba | undefined;
  /** The left, top, right and bottom of a CGPath's points. */
  pathBox(pointer: number): Edges | undefined;
  textState(context: number): TextState;
  paint(context: number, draw: (canvas: TextCanvas) => void): boolean;
}
