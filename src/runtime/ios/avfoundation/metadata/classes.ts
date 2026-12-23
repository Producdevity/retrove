import type { DeferredClasses } from "../../frameworks/deferred";

/** The classes that hold the metadata of media. */
export const MetadataClasses: DeferredClasses = {
  AVMetadataItem: {
    parent: "NSObject",
    class:
      "metadataItemsFromArray:withKey:keySpace: metadataItemsFromArray:withLocale: " +
      "metadataItemsFromArray:filteredAndSortedAccordingToPreferredLanguages: " +
      "metadataItemsFromArray:filteredByMetadataItemFilter:",
    instance:
      "init copyWithZone: mutableCopyWithZone: key keySpace commonKey value locale " +
      "extraAttributes stringValue numberValue dateValue dataValue statusOfValueForKey:error: " +
      "loadValuesAsynchronouslyForKeys:completionHandler: dealloc",
    structures: "time duration",
  },
  AVMutableMetadataItem: {
    parent: "AVMetadataItem",
    class: "metadataItem",
    instance: "setKey: setKeySpace: setValue: setLocale: setExtraAttributes: setTime: setDuration:",
  },
  AVMetadataItemFilter: { parent: "NSObject", class: "metadataItemFilterForSharing" },
  AVTimedMetadataGroup: {
    parent: "NSObject",
    instance: "initWithItems:timeRange: copyWithZone: mutableCopyWithZone: items dealloc",
    structures: "timeRange",
  },
  MPTimedMetadata: {
    parent: "NSObject",
    instance: "key keyspace value timestamp allMetadata dealloc",
  },
  AVMutableTimedMetadataGroup: {
    parent: "AVTimedMetadataGroup",
    instance: "setItems: setTimeRange:",
  },
};
