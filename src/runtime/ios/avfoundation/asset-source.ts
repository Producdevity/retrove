import { readVideoBlob, videoMime } from "../media/video-source";
import type { VideoArchive } from "../media/video-source";
import { readPicture, type MoviePicture } from "../media/movie-picture";
import { pictureSize } from "../media/shown-picture";
import { AvError, KeyStatus, MediaType } from "./constants";
import { MediaFailure } from "./element";
import { MEDIA_EVENT_MS, mediaEvent, MediaLate } from "./media-event";
import { download, unlessOffline } from "../frameworks/download";
import type { VideoNode } from "./element";
import { LateFiles } from "./late-files";
import { openMedia } from "../media/open-media";
import { IDENTITY_TRANSFORM, probeTracks, UNDETERMINED_LANGUAGE } from "./track-probe";
import type { TrackInfo } from "./track-probe";

export interface AssetInfo {
  /** Seconds, or NaN when the media does not say. */
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly tracks: readonly TrackInfo[];
  /** False for a file that can be read but that the browser does not play. */
  readonly playable: boolean;
}

/** Where an asset's media comes from: a file of the app or a network address. */
export type AssetLocation =
  | { readonly kind: "bundle"; readonly path: string }
  /** A file the app wrote or downloaded, by its path on the device. */
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "remote"; readonly href: string };

export interface SourceHost {
  readonly archive: VideoArchive & { has(path: string): boolean };
  /** An element that will play for the user. */
  createVideo(): VideoNode;
  /** An element that only looks into media. */
  createSilentVideo(): VideoNode;
  /** The contents of a file outside the bundle. */
  readFile(path: string): Promise<Uint8Array | undefined>;
}

/** The media behind an AVAsset: a file or network address, or what a composition puts together. */
export interface MediaSource {
  /** AVKeyValueStatus of the metadata. */
  readonly status: number;
  readonly failure: MediaFailure | undefined;
  /** The address the browser plays the media from. */
  href(): Promise<string>;
  picture(): Promise<MoviePicture | undefined>;
  load(): Promise<AssetInfo>;
  /** The media file, or undefined for media from the network and for compositions. */
  file(): Promise<Blob | undefined>;
  /** Whether the media is on the device, where it can be read and not only played. */
  isLocal(): Promise<boolean>;
  /** Waits for the browser's player to do something with the file; fails at once if it was late before. */
  timely<Result>(work: () => Promise<Result>): Promise<Result>;
  close(): void;
}

/** The media of one AVURLAsset: its browser address, container tracks and loaded metadata. */
export class AssetSource implements MediaSource {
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

  /** What the file says about its picture. */
  picture(): Promise<MoviePicture | undefined> {
    this.#picture ??= this.file().then(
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

  async isLocal(): Promise<boolean> {
    return (await this.#where()).kind !== "remote";
  }

  async timely<Result>(work: () => Promise<Result>): Promise<Result> {
    const location = await this.#where();
    if (location.kind === "remote") return work();
    // A file that the app writes anew gets another chance.
    const size = (await this.file())?.size ?? 0;
    return new LateFiles(this.host).timely(`${location.kind} ${location.path} ${size}`, work);
  }

  file(): Promise<Blob | undefined> {
    this.#blob ??= this.#where().then(async (location) => {
      if (location.kind === "remote") return undefined;
      const { path } = location;
      if (location.kind === "bundle" && this.host.archive.has(path))
        return readVideoBlob(this.host.archive, path);
      const bytes = location.kind === "file" ? await this.host.readFile(path) : undefined;
      if (!bytes) throw new MediaFailure(AvError.Unknown, `Missing media file ${path}`);
      return new Blob([Uint8Array.from(bytes)], { type: videoMime(path) });
    });
    return this.#blob;
  }

  async #resolve(): Promise<string> {
    const location = await this.#where();
    if (location.kind === "remote") return location.href;
    const blob = await this.file();
    if (!blob) throw new MediaFailure(AvError.Unknown, "Media is unavailable");
    this.#objectURL = URL.createObjectURL(blob);
    return this.#objectURL;
  }

  async #probe(): Promise<AssetInfo> {
    try {
      return await this.timely(() => this.#played());
    } catch (error) {
      const blob = await this.file().catch(() => undefined);
      if (!blob) throw error;
      const info = await unlessOffline(
        async () => {
          const code = await download("a part of AVFoundation", () => import("./sound/file-info"));
          return code.unplayableInfo(blob);
        },
        () => undefined,
      );
      if (!info) throw error;
      return { ...info, playable: error instanceof MediaLate };
    }
  }
  /** The metadata as the browser's player sees it. */
  async #played(): Promise<AssetInfo> {
    const href = await this.href();
    const video = this.host.createSilentVideo();
    try {
      const { surface } = video;
      // Media from the network may take as long as the network does.
      const limit = (await this.isLocal()) ? MEDIA_EVENT_MS : undefined,
        loaded = mediaEvent(surface, "loadedmetadata", limit, (end) => {
          const refused = () =>
            end(new MediaFailure(AvError.FileFormatNotRecognized, "Media is not playable"));
          surface.addEventListener("error", refused, { once: true });
        });
      openMedia(surface, href);
      await loaded;
      const blob = await this.file();
      const container = blob ? await probeTracks(blob).catch(() => []) : [];
      const size = pictureSize(surface, await this.picture());
      return {
        duration: surface.duration,
        ...size,
        tracks: container.length > 0 ? container : elementTracks(size, surface.duration),
        playable: true,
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
