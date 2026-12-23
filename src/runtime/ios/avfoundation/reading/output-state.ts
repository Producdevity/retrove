import type { Span } from "../timeline/timeline";
import type { SampleStream } from "./sample-stream";

/** An AVAssetReaderOutput. */
export interface OutputState {
  readonly mediaType: string;
  /** Retained AVAssetTrack objects. */
  readonly tracks: readonly number[];
  /** The retained settings dictionary, or zero. */
  readonly settings: number;
  /** A retained AVAudioMix or AVVideoComposition, by the kind of output. */
  mix: number;
  /** The retained algorithm for sound whose speed changes. */
  pitch: number;
  copiesData: boolean;
  /** The reader it was added to, or zero. */
  reader: number;
  stream: SampleStream | undefined;
  ended: boolean;
  open(state: OutputState, span: Span): Promise<SampleStream>;
}
