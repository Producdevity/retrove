import type { GuestArguments } from "../objc/host";
import type { MediaHost } from "./objects/media-host";

/** kCMTimeInvalid is all zeros. */
const TIME_BYTES = 24;

/** The status of a function that is not there (unimpErr). */
export const UNIMPLEMENTED = -4;
/** Functions that return a CMTime over their first argument. */
const TIMES = /(?:TimeStamp|Duration|GetTime|WithTimeScale|SyncConvertTime|FromSystemUnits)$/u;
/** Functions whose objects are their result, so that nil says enough. */
const OBJECTS = /^_(?:CMMemoryPool|CVPixelFormat|MTCopy)/u;
const STATUSES =
  /Create|Enqueue|Reset|Set|Add|Remove|Mark|InstallTrigger|CallForEach|Invalidate|Barrier|AnchorTime|AndRate$|H264|TimingInfo|TextFormat|GetSourceAudio/u;

/** Yes, or an app would go on taking from a queue that gives nothing. */
const EMPTY = "_CMBufferQueueIsEmpty";

/** What an app hears from a function of CoreMedia whose code cannot be downloaded. */
export function offlineAnswer(host: MediaHost, name: string, args: GuestArguments): number {
  if (OBJECTS.test(name)) return 0;
  if (name === EMPTY) return 1;
  if (TIMES.test(name)) {
    host.cpu.write(args(0), new Uint8Array(TIME_BYTES));
    return 0;
  }
  return STATUSES.test(name) ? UNIMPLEMENTED : 0;
}
