import type { PictureSettings } from "../settings/picture-settings";
import type { SoundSettings } from "../settings/sound-settings";
import type { Time } from "../../media/time/rational";
import type { TrackTransform } from "../track-probe";
import type { FileKind } from "./file-types";
import type { InputSink } from "./sinks";

/** AVAssetWriterStatus. */
export const WriterStatus = {
  Unknown: 0,
  Writing: 1,
  Completed: 2,
  Failed: 3,
  Cancelled: 4,
} as const;

/** What an input does with its samples. */
export type InputFormat =
  | { readonly kind: "picture"; readonly picture: PictureSettings }
  | SoundSettings
  /** The samples go into the file as they come. */
  | { readonly kind: "packets" }
  /** The app asks for a codec that nothing here encodes. */
  | { readonly kind: "unknown" };

/** The block that an app has called whenever an input can take more. */
export interface MediaRequest {
  /** A retained queue and a copied block. */
  readonly queue: number;
  readonly block: number;
  running: boolean;
}
export interface InputState {
  readonly mediaType: string;
  readonly format: InputFormat;
  /** Retained objects, or zero. */
  readonly settings: number;
  readonly hint: number;
  metadata: number;
  /** The writer it was added to, or zero; writers retain their inputs. */
  writer: number;
  realTime: boolean;
  enabled: boolean;
  transform: TrackTransform;
  volume: number;
  size: { readonly width: number; readonly height: number };
  timescale: number;
  language: string | undefined;
  extendedLanguage: string | undefined;
  /** What `readyForMoreMediaData` says. */
  ready: boolean;
  finished: boolean;
  sink: InputSink | undefined;
  request: MediaRequest | undefined;
  /** Samples of several threads go in one after the other. */
  order: Promise<unknown>;
}
export interface WriterState {
  /** The retained NSURL. */
  readonly url: number;
  readonly fileType: string;
  readonly kind: FileKind;
  /** Retained AVAssetWriterInput and AVAssetWriterInputGroup objects. */
  readonly inputs: number[];
  readonly groups: number[];
  status: number;
  /** A retained NSError, or zero. */
  error: number;
  metadata: number;
  start: Time | undefined;
  end: Time | undefined;
  timescale: number;
  fragment: Time;
  expected: Time;
  streamed: boolean;
}
export interface GroupState {
  /** Retained inputs and the one that players use, or zero. */
  readonly inputs: readonly number[];
  readonly preferred: number;
}
