import type { DeferredClasses } from "../../frameworks/deferred";

const LOG = {
  parent: "NSObject",
  instance: "events extendedLogData extendedLogDataStringEncoding dealloc",
};
const ACCESS =
  "URI serverAddress playbackSessionID playbackStartDate numberOfSegmentsDownloaded " +
  "numberOfServerAddressChanges numberOfStalls numberOfDroppedVideoFrames " +
  "numberOfBytesTransferred playbackStartOffset segmentsDownloadedDuration durationWatched " +
  "observedBitrate indicatedBitrate dealloc";
const ITEM_ACCESS =
  "playbackType numberOfMediaRequests mediaRequestsWWAN downloadOverdue startupTime " +
  "transferDuration observedMaxBitrate observedMinBitrate observedBitrateStandardDeviation " +
  "switchBitrate";
const ERROR_EVENT = {
  parent: "NSObject",
  instance:
    "URI date errorComment errorDomain playbackSessionID serverAddress errorStatusCode dealloc",
};

/** The classes around a playing item: its outputs, its logs and the choice of its tracks. */
export const PlayingClasses: DeferredClasses = {
  AVPlayerItemOutput: {
    parent: "NSObject",
    instance: "suppressesPlayerRendering setSuppressesPlayerRendering: dealloc",
    structures: "itemTimeForHostTime: itemTimeForMachAbsoluteTime:",
  },
  AVPlayerItemVideoOutput: {
    parent: "AVPlayerItemOutput",
    instance:
      "initWithPixelBufferAttributes: hasNewPixelBufferForItemTime: " +
      "copyPixelBufferForItemTime:itemTimeForDisplay: delegate delegateQueue setDelegate:queue: " +
      "requestNotificationOfMediaDataChangeWithAdvanceInterval:",
  },
  AVPlayerItemLegibleOutput: {
    parent: "AVPlayerItemOutput",
    instance:
      "init initWithMediaSubtypesForNativeRepresentation: delegate delegateQueue " +
      "setDelegate:queue: advanceIntervalForDelegateInvocation " +
      "setAdvanceIntervalForDelegateInvocation: textStylingResolution setTextStylingResolution:",
  },
  AVPlayerItemAccessLog: LOG,
  AVPlayerItemErrorLog: LOG,
  MPMovieAccessLog: LOG,
  MPMovieErrorLog: LOG,
  AVPlayerItemAccessLogEvent: { parent: "NSObject", instance: `${ACCESS} ${ITEM_ACCESS}` },
  MPMovieAccessLogEvent: { parent: "NSObject", instance: ACCESS },
  AVPlayerItemErrorLogEvent: ERROR_EVENT,
  MPMovieErrorLogEvent: ERROR_EVENT,
  AVMediaSelectionGroup: {
    parent: "NSObject",
    class:
      "mediaSelectionOptionsFromArray:withMediaCharacteristics: " +
      "mediaSelectionOptionsFromArray:withoutMediaCharacteristics: " +
      "mediaSelectionOptionsFromArray:withLocale: playableMediaSelectionOptionsFromArray: " +
      "mediaSelectionOptionsFromArray:filteredAndSortedAccordingToPreferredLanguages:",
    instance: "options allowsEmptySelection mediaSelectionOptionWithPropertyList: dealloc",
  },
  AVMediaSelectionOption: {
    parent: "NSObject",
    instance:
      "mediaType mediaSubTypes hasMediaCharacteristic: isPlayable extendedLanguageTag " +
      "displayName displayNameWithLocale: locale commonMetadata availableMetadataFormats " +
      "metadataForFormat: associatedMediaSelectionOptionInMediaSelectionGroup: propertyList dealloc",
  },
  AVPlayerMediaSelectionCriteria: {
    parent: "NSObject",
    instance:
      "initWithPreferredLanguages:preferredMediaCharacteristics: preferredLanguages " +
      "preferredMediaCharacteristics dealloc",
  },
};
