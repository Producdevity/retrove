import { AvError } from "../constants";
import type { AvHost } from "../host";
import { readingContext } from "../reading/context";
import type { ReadingContext } from "../reading/context";
import type { AvRegistry, ItemState } from "../state";
import { accessEvent, errorEvent, LOG_KINDS, LOG_PREFIXES } from "./playback-logs";
import type { LogKind } from "./playback-logs";

/** The log of an item; zero for a file, and while there is nothing to say. */
export async function itemLog(
  host: AvHost,
  registry: AvRegistry,
  item: ItemState,
  kind: LogKind,
): Promise<number> {
  const { source } = registry.asset(item.asset),
    { surface, failure } = item.media;
  if (await source.isLocal()) return 0;
  const { logs } = readingContext(host, registry),
    uri = await source.href();
  if (kind === "access")
    return surface.readyState > 0
      ? logs.create("AVPlayerItem", kind, [accessEvent(uri, surface)])
      : 0;
  return failure
    ? logs.create("AVPlayerItem", kind, [errorEvent(uri, failure.code, failure.message)])
    : 0;
}

/** The log of an MPMoviePlayerController that plays `video`; zero while there is nothing to say. */
export function movieLog(
  { logs }: Pick<ReadingContext, "logs">,
  kind: LogKind,
  video: HTMLVideoElement,
): number {
  const { currentSrc, error, readyState } = video;
  if (kind === "access")
    return readyState > 0 ? logs.create("MPMovie", kind, [accessEvent(currentSrc, video)]) : 0;
  return error
    ? logs.create("MPMovie", kind, [errorEvent(currentSrc, AvError.Unknown, error.message)])
    : 0;
}

export function installLogs({ host, logs }: ReadingContext): void {
  for (const prefix of LOG_PREFIXES) for (const kind of LOG_KINDS) logs.install(host, prefix, kind);
}
