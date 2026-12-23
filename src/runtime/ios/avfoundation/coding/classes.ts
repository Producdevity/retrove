import type { DeferredClasses } from "../../objc/deferred";

/** The methods of NSCoder for times. */
export const CodingClasses: DeferredClasses = {
  NSCoder: {
    instance: "encodeCMTime:forKey: encodeCMTimeRange:forKey: encodeCMTimeMapping:forKey:",
    structures: "decodeCMTimeForKey: decodeCMTimeRangeForKey: decodeCMTimeMappingForKey:",
  },
};
