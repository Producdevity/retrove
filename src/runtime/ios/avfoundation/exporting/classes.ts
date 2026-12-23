import type { DeferredClasses } from "../../frameworks/deferred";

/** The classes that make new files of assets. */
export const ExportingClasses: DeferredClasses = {
  AVAssetExportSession: {
    parent: "NSObject",
    class:
      "exportSessionWithAsset:presetName: allExportPresets exportPresetsCompatibleWithAsset: " +
      "determineCompatibilityOfExportPreset:withAsset:outputFileType:completionHandler:",
    instance:
      "initWithAsset:presetName: asset presetName supportedFileTypes " +
      "determineCompatibleFileTypesWithCompletionHandler: outputFileType setOutputFileType: " +
      "outputURL setOutputURL: metadata setMetadata: metadataItemFilter setMetadataItemFilter: " +
      "audioTimePitchAlgorithm setAudioTimePitchAlgorithm: audioMix setAudioMix: " +
      "videoComposition setVideoComposition: customVideoCompositor shouldOptimizeForNetworkUse " +
      "setShouldOptimizeForNetworkUse: fileLengthLimit setFileLengthLimit: setTimeRange: status " +
      "error progress estimatedOutputFileLength exportAsynchronouslyWithCompletionHandler: " +
      "cancelExport dealloc",
    structures: "timeRange maxDuration",
  },
  AVOutputSettingsAssistant: {
    parent: "NSObject",
    class: "availableOutputSettingsPresets outputSettingsAssistantWithPreset:",
    instance:
      "audioSettings videoSettings outputFileType sourceAudioFormat setSourceAudioFormat: " +
      "sourceVideoFormat setSourceVideoFormat: setSourceVideoAverageFrameDuration: " +
      "setSourceVideoMinFrameDuration: dealloc",
    structures: "sourceVideoAverageFrameDuration sourceVideoMinFrameDuration",
  },
};
