import type { DeferredClasses } from "../../objc/deferred";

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
};
