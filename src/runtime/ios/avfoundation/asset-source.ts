import { readVideoBlob } from "../media/video-source";
import type { VideoArchive } from "../media/video-source";
import { readPicture, type MoviePicture } from "../media/movie-picture";
import { pictureSize } from "../media/shown-picture";
import { AvError, KeyStatus, MediaType } from "./constants";
import { MediaFailure } from "./element";
import type { VideoNode } from "./element";
import { IDENTITY_TRANSFORM, probeTracks, UNDETERMINED_LANGUAGE } from "./track-probe";
import type { TrackInfo } from "./track-probe";

export interface AssetInfo {
  /** Seconds, or NaN when the media does not say. */
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly tracks: readonly TrackInfo[];
}

/** Where an asset's media comes from: a file in the app bundle or a network address. */
export type AssetLocation =
  | { readonly kind: "bundle"; readonly path: string }
  | { readonly kind: "remote"; readonly href: string };

export interface SourceHost {
  readonly archive: VideoArchive & { has(path: string): boolean };
  createVideo(): VideoNode;
}

/** The media of one AVURLAsset: its browser address, container tracks and loaded metadata. */
export class AssetSource {
  status: number = KeyStatus.Unknown;
  failure: MediaFailure | undefined;
  #location: Promise<AssetLocation> | undefined;
  #blob: Promise<Blob | undefined> | undefined;
  #href: Promise<string> | undefined;
  #picture: Promise<MoviePicture | undefined> | undefined;
  #info: Promise<AssetInfo> | undefined;
  #objectURL: string | undefined;

  constructor(
    private readonly host: SourceHost,
    private readonly locate: () => Promise<AssetLocation>,
  ) {}

  /** Asks for the location once and only when the media is first needed. */
  #where(): Promise<AssetLocation> {
    this.#location ??= this.locate();
    return this.#location;
  }

  /** The address the browser plays the media from. */
  href(): Promise<string> {
    this.#href ??= this.#resolve();
    return this.#href;
  }

  /** What a file in the bundle says about its picture. */
  picture(): Promise<MoviePicture | undefined> {
    this.#picture ??= this.#bundleBlob().then(
      (blob) => blob && readPicture(blob),
      () => undefined,
    );
    return this.#picture;
  }

  /** Loads and decodes the metadata once; later calls share the outcome. */
  load(): Promise<AssetInfo> {
    if (!this.#info) {
      this.status = KeyStatus.Loading;
      this.#info = this.#probe().then(
        (info) => {
          this.status = KeyStatus.Loaded;
          return info;
        },
        (error: unknown) => {
          this.status = KeyStatus.Failed;
          this.failure = failureOf(error);
          throw this.failure;
        },
      );
    }
    return this.#info;
  }

  close(): void {
    if (this.#objectURL) URL.revokeObjectURL(this.#objectURL);
    this.#objectURL = undefined;
  }

  #bundleBlob(): Promise<Blob | undefined> {
    this.#blob ??= this.#where().then(async (location) => {
      if (location.kind !== "bundle") return undefined;
      if (!this.host.archive.has(location.path))
        throw new MediaFailure(AvError.Unknown, `Missing media file ${location.path}`);
      return readVideoBlob(this.host.archive, location.path);
    });
    return this.#blob;
  }

  async #resolve(): Promise<string> {
    const location = await this.#where();
    if (location.kind === "remote") return location.href;
    const blob = await this.#bundleBlob();
    if (!blob) throw new MediaFailure(AvError.Unknown, "Media is unavailable");
    this.#objectURL = URL.createObjectURL(blob);
    return this.#objectURL;
  }

  async #probe(): Promise<AssetInfo> {
    const href = await this.href();
    const video = this.host.createVideo();
    try {
      const { surface } = video;
      const loaded = new Promise<void>((resolve, reject) => {
        surface.addEventListener("loadedmetadata", () => resolve(), { once: true });
        surface.addEventListener(
          "error",
          () => reject(new MediaFailure(AvError.FileFormatNotRecognized, "Media is not playable")),
          { once: true },
        );
      });
      surface.src = href;
      await loaded;
      const blob = await this.#bundleBlob();
      const container = blob ? await probeTracks(blob).catch(() => []) : [];
      const size = pictureSize(surface, await this.picture());
      return {
        duration: surface.duration,
        ...size,
        tracks: container.length > 0 ? container : elementTracks(size, surface.duration),
      };
    } finally {
      video.dispose();
    }
  }
}

/** Tracks for media whose container is not read: only what the element itself shows. */
function elementTracks(size: { width: number; height: number }, duration: number): TrackInfo[] {
  const seen = size.width > 0 ? MediaType.Video : MediaType.Audio;
  return [
    {
      id: 1,
      mediaType: seen,
      enabled: true,
      ...size,
      timescale: 0,
      duration: Number.isFinite(duration) ? duration : 0,
      frameRate: 0,
      transform: IDENTITY_TRANSFORM,
      dataBytes: 0,
      language: UNDETERMINED_LANGUAGE,
    },
  ];
}

function failureOf(error: unknown): MediaFailure {
  return error instanceof MediaFailure ? error : new MediaFailure(AvError.Unknown, String(error));
}
