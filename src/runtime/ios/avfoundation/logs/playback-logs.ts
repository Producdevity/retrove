import { doubleWide } from "../../libc/float-words";
import type { FoundationHost, HostMethod } from "../../objc/host";
import type { ServiceHost } from "../../services/host";
import { AV_ERROR_DOMAIN } from "../constants";
import type { VideoSurface } from "../element";
import { Instances, releaseAll } from "../reading/instances";

/** The classes of AVPlayerItem and of MPMoviePlayerController differ only in this. */
export type LogPrefix = "AVPlayerItem" | "MPMovie";
export const LOG_PREFIXES: readonly LogPrefix[] = ["AVPlayerItem", "MPMovie"];

type LogHost = Pick<
  ServiceHost,
  "alloc" | "classNamed" | "autorelease" | "array" | "string" | "retain" | "release" | "destroy"
>;
export type LogValue = string | number;
export type LogEvent = Readonly<Record<string, LogValue | undefined>>;

/** What a log says of a number that the browser keeps to itself. */
const UNKNOWN = -1;
const UTF8 = 4;
/** Values of an event by how they are returned; a missing object is nil. */
export const EventValues = {
  access: {
    objects: ["URI", "serverAddress", "playbackSessionID", "playbackType", "playbackStartDate"],
    words: [
      "numberOfSegmentsDownloaded",
      "numberOfMediaRequests",
      "mediaRequestsWWAN",
      "numberOfServerAddressChanges",
      "numberOfStalls",
      "numberOfDroppedVideoFrames",
      "downloadOverdue",
    ],
    wide: ["numberOfBytesTransferred"],
    doubles: [
      "playbackStartOffset",
      "segmentsDownloadedDuration",
      "durationWatched",
      "startupTime",
      "transferDuration",
      "observedBitrate",
      "indicatedBitrate",
      "observedMaxBitrate",
      "observedMinBitrate",
      "observedBitrateStandardDeviation",
      "switchBitrate",
    ],
  },
  error: {
    objects: ["URI", "date", "errorComment", "errorDomain", "playbackSessionID", "serverAddress"],
    words: ["errorStatusCode"],
    wide: [],
    doubles: [],
  },
} as const;
/** What the older classes of MediaPlayer lack. */
export const ONLY_ITEMS: readonly string[] = [
  "numberOfMediaRequests",
  "mediaRequestsWWAN",
  "downloadOverdue",
  "playbackType",
  "startupTime",
  "transferDuration",
  "observedMaxBitrate",
  "observedMinBitrate",
  "observedBitrateStandardDeviation",
  "switchBitrate",
];
export type LogKind = keyof typeof EventValues;
export const LOG_KINDS: readonly LogKind[] = ["access", "error"];
export const logClass = (prefix: LogPrefix, kind: LogKind): string =>
  `${prefix}${kind === "access" ? "Access" : "Error"}Log`;

const watched = (played: TimeRanges | undefined): number => {
  let seconds = 0;
  for (let index = 0; index < (played?.length ?? 0); index++)
    seconds += (played?.end(index) ?? 0) - (played?.start(index) ?? 0);
  return seconds;
};

/** What a browser says about the playback of media from the network. */
export function accessEvent(
  uri: string,
  surface: VideoSurface & Partial<Pick<HTMLVideoElement, "played" | "getVideoPlaybackQuality">>,
): LogEvent {
  const { played, duration } = surface;
  return {
    URI: uri,
    playbackType: Number.isFinite(duration) ? "VOD" : "LIVE",
    playbackStartOffset: played?.length ? played.start(0) : 0,
    durationWatched: watched(played),
    numberOfDroppedVideoFrames: surface.getVideoPlaybackQuality?.().droppedVideoFrames,
  };
}
export const errorEvent = (uri: string, code: number, comment: string): LogEvent => ({
  URI: uri,
  errorStatusCode: code,
  errorDomain: AV_ERROR_DOMAIN,
  errorComment: comment,
});

/** The access and error logs of players, which describe media from the network. */
export class PlaybackLogs {
  readonly #events = new Instances<LogEvent>("log event");
  readonly #logs = new Instances<{ readonly events: readonly number[] }>("log");
  constructor(private readonly host: LogHost) {}

  /** An autoreleased log. */
  create(prefix: LogPrefix, kind: LogKind, events: readonly LogEvent[]): number {
    const { host } = this,
      name = logClass(prefix, kind),
      made = events.map((event) =>
        this.#events.add(host.alloc(host.classNamed(`${name}Event`)), event),
      );
    return host.autorelease(this.#logs.add(host.alloc(host.classNamed(name)), { events: made }));
  }
  install(sink: Pick<FoundationHost, "method">, prefix: LogPrefix, kind: LogKind): void {
    const { host } = this,
      method = (className: string, selector: string, implementation: HostMethod) =>
        sink.method(className, false, selector, implementation),
      name = logClass(prefix, kind),
      { objects, words, wide, doubles } = EventValues[kind],
      value = (self: number, key: string) => this.#events.get(self)[key],
      number = (self: number, key: string) => Number(value(self, key) ?? UNKNOWN);
    method(name, "events", (self) => host.array(this.#logs.get(self).events));
    method(name, "extendedLogData", () => 0);
    method(name, "extendedLogDataStringEncoding", () => UTF8);
    method(name, "dealloc", async (self) => {
      await releaseAll(host, this.#logs.take(self)?.events ?? []);
      host.destroy(self);
    });
    const event = (
      keys: readonly string[],
      read: (self: number, key: string) => number | bigint,
    ) => {
      for (const key of keys)
        if (prefix === "AVPlayerItem" || !ONLY_ITEMS.includes(key))
          method(`${name}Event`, key, (self) => read(self, key));
    };
    event(objects, (self, key) => {
      const text = value(self, key);
      return typeof text === "string" ? host.string(text) : 0;
    });
    event(words, number);
    event(wide, (self, key) => BigInt(number(self, key)));
    event(doubles, (self, key) => doubleWide(number(self, key)));
    method(`${name}Event`, "dealloc", (self) => {
      this.#events.take(self);
      host.destroy(self);
    });
  }
}
