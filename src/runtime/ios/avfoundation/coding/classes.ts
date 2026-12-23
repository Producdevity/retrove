import type { DeferredClasses } from "../../frameworks/deferred";

/** The methods of NSCoder for times. */
export const CodingClasses: DeferredClasses = {
  NSCoder: {
    instance: "encodeCMTime:forKey: encodeCMTimeRange:forKey: encodeCMTimeMapping:forKey:",
    structures: "decodeCMTimeForKey: decodeCMTimeRangeForKey: decodeCMTimeMappingForKey:",
  },
};
