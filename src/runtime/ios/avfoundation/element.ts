import type { MovieElement } from "../media/movie-playback";
import type { PictureElement } from "../media/shown-picture";
import type { VisibilitySource } from "../uikit/application/display-refresh";

interface Ranges {
  readonly length: number;
  start(index: number): number;
  end(index: number): number;
}

/** The part of an HTMLVideoElement the players use; the page supplies real elements. */
export interface VideoSurface extends MovieElement {
  src: string;
  currentTime: number;
  readonly duration: number;
  readonly readyState: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
  readonly buffered: Ranges;
  readonly textTracks?: TextTrackList;
  readonly error: { readonly code: number } | null;
  volume: number;
  muted: boolean;
  playbackRate: number;
  readonly style: PictureElement["style"] & { objectFit: string; display: string };
  canPlayType(type: string): string;
  load(): void;
}

export interface VideoNode {
  readonly surface: VideoSurface;
  /** The element the compositor places, when the page has one. */
  readonly node: HTMLElement | undefined;
  readonly document: VisibilitySource;
  /** Removes the element from the page and drops its media. */
  dispose(): void;
}

/** A failed load or playback, with the AVError code an app sees. */
export class MediaFailure extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}
