import { CodingClasses } from "../coding/classes";
import { MetadataClasses } from "../metadata/classes";
import { ExportingClasses } from "../exporting/classes";
import { PlayingClasses } from "../outputs/classes";
import { CompositingClasses } from "../compositing/classes";
import { WritingClasses } from "../writing/classes";
import type { DeferredClasses } from "../../frameworks/deferred";

/** The classes that read and mix media, whose code loads when an app first uses one. */
export const ReadingClasses: DeferredClasses = {
  AVAssetReader: {
    parent: "NSObject",
    class: "assetReaderWithAsset:error:",
    instance:
      "initWithAsset:error: asset status error outputs canAddOutput: addOutput: startReading " +
      "cancelReading setTimeRange: dealloc",
    structures: "timeRange",
  },
  AVAssetReaderOutput: {
    parent: "NSObject",
    instance:
      "mediaType alwaysCopiesSampleData setAlwaysCopiesSampleData: copyNextSampleBuffer dealloc",
  },
  AVAssetReaderTrackOutput: {
    parent: "AVAssetReaderOutput",
    class: "assetReaderTrackOutputWithTrack:outputSettings:",
    instance:
      "initWithTrack:outputSettings: track outputSettings audioTimePitchAlgorithm " +
      "setAudioTimePitchAlgorithm:",
  },
  AVAssetReaderAudioMixOutput: {
    parent: "AVAssetReaderOutput",
    class: "assetReaderAudioMixOutputWithAudioTracks:audioSettings:",
    instance:
      "initWithAudioTracks:audioSettings: audioTracks audioSettings audioMix setAudioMix: " +
      "audioTimePitchAlgorithm setAudioTimePitchAlgorithm:",
  },
  AVAssetReaderVideoCompositionOutput: {
    parent: "AVAssetReaderOutput",
    class: "assetReaderVideoCompositionOutputWithVideoTracks:videoSettings:",
    instance:
      "initWithVideoTracks:videoSettings: videoTracks videoSettings videoComposition " +
      "setVideoComposition: customVideoCompositor",
  },
  ...CompositingClasses,
  ...PlayingClasses,
  ...WritingClasses,
  ...ExportingClasses,
  ...MetadataClasses,
  ...CodingClasses,
  AVAssetTrackGroup: { parent: "NSObject" },
  AVAssetImageGenerator: {
    parent: "NSObject",
    class: "assetImageGeneratorWithAsset:",
    instance:
      "initWithAsset: asset customVideoCompositor appliesPreferredTrackTransform " +
      "setAppliesPreferredTrackTransform: apertureMode setApertureMode: videoComposition " +
      "setVideoComposition: setMaximumSize: setRequestedTimeToleranceBefore: " +
      "setRequestedTimeToleranceAfter: copyCGImageAtTime:actualTime:error: " +
      "generateCGImagesAsynchronouslyForTimes:completionHandler: cancelAllCGImageGeneration dealloc",
    structures: "maximumSize requestedTimeToleranceBefore requestedTimeToleranceAfter",
  },
  AVAudioMixInputParameters: {
    parent: "NSObject",
    instance:
      "init trackID audioTapProcessor audioTimePitchAlgorithm copy copyWithZone: dealloc " +
      "getVolumeRampForTime:startVolume:endVolume:timeRange:",
  },
  AVMutableAudioMixInputParameters: {
    parent: "AVAudioMixInputParameters",
    class: "audioMixInputParameters audioMixInputParametersWithTrack:",
    instance:
      "setTrackID: setAudioTapProcessor: setAudioTimePitchAlgorithm: setVolume:atTime: " +
      "setVolumeRampFromStartVolume:toEndVolume:timeRange:",
  },
  AVAudioMix: { parent: "NSObject", instance: "init inputParameters copy copyWithZone: dealloc" },
  AVMutableAudioMix: {
    parent: "AVAudioMix",
    class: "audioMix",
    instance: "setInputParameters:",
  },
  AVComposition: {
    parent: "AVAsset",
    instance: "init copy copyWithZone: mutableCopy mutableCopyWithZone: dealloc",
    structures: "naturalSize duration",
  },
  AVMutableComposition: {
    parent: "AVComposition",
    class: "composition",
    instance:
      "setNaturalSize: addMutableTrackWithMediaType:preferredTrackID: removeTrack: " +
      "mutableTrackCompatibleWithTrack: insertTimeRange:ofAsset:atTime:error: " +
      "insertTimeRange:ofAsset:atTime:completionHandler: " +
      "insertEmptyTimeRange: removeTimeRange: scaleTimeRange:toDuration:",
  },
  AVCompositionTrack: {
    parent: "AVAssetTrack",
    instance: "segments segmentForTrackTime: preferredVolume extendedLanguageTag dealloc",
    structures: "timeRange",
  },
  AVMutableCompositionTrack: {
    parent: "AVCompositionTrack",
    instance:
      "setNaturalTimeScale: setPreferredTransform: setPreferredVolume: setLanguageCode: " +
      "setExtendedLanguageTag: insertTimeRange:ofTrack:atTime:error: " +
      "insertTimeRanges:ofTracks:atTime:error: insertEmptyTimeRange: removeTimeRange: " +
      "scaleTimeRange:toDuration: validateTrackSegments:error: setSegments:",
  },
  AVCompositionTrackSegment: {
    parent: "AVAssetTrackSegment",
    class:
      "compositionTrackSegmentWithTimeRange: " +
      "compositionTrackSegmentWithURL:trackID:sourceTimeRange:targetTimeRange:",
    instance:
      "initWithTimeRange: initWithURL:trackID:sourceTimeRange:targetTimeRange: isEmpty sourceURL " +
      "sourceTrackID dealloc",
    structures: "timeMapping",
  },
};
