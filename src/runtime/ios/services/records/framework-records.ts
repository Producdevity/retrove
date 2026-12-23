import type { FrameworkExports, FrameworkHost } from "../../frameworks/framework";
import { emptyGetters } from "../../frameworks/helpers";

/**
 * Records only the system makes: activities the motion coprocessor recognizes, and what a streamed
 * movie logs. Neither exists here, so nothing hands one out and an app's own has nothing in it.
 */
const RECORDS: readonly (readonly [string, string, string])[] = [
  [
    "CMMotionActivity",
    "CMLogItem",
    "automotive confidence running startDate stationary unknown walking",
  ],
  ["MPMovieAccessLog", "NSObject", "events extendedLogData extendedLogDataStringEncoding"],
  [
    "MPMovieAccessLogEvent",
    "NSObject",
    "URI indicatedBitrate numberOfBytesTransferred numberOfDroppedVideoFrames numberOfSegmentsDownloaded numberOfServerAddressChanges numberOfStalls observedBitrate playbackSessionID playbackStartDate playbackStartOffset segmentsDownloadedDuration serverAddress durationWatched",
  ],
  ["MPMovieErrorLog", "NSObject", "events extendedLogData extendedLogDataStringEncoding"],
  [
    "MPMovieErrorLogEvent",
    "NSObject",
    "URI date errorComment errorDomain errorStatusCode playbackSessionID serverAddress",
  ],
  ["MPTimedMetadata", "NSObject", "allMetadata key keyspace timestamp value"],
];

export function install({ service }: FrameworkHost): FrameworkExports {
  for (const [name, parent, getters] of RECORDS) {
    service.hostClass(name, parent);
    emptyGetters(service, name, getters);
  }
  return {};
}
