import type { DeferredClasses } from "../../frameworks/deferred";

/** The classes that write media files. */
export const WritingClasses: DeferredClasses = {
  AVAssetWriter: {
    parent: "NSObject",
    class: "assetWriterWithURL:fileType:error:",
    instance:
      "initWithURL:fileType:error: outputURL outputFileType status error inputs inputGroups " +
      "availableMediaTypes metadata setMetadata: movieTimeScale setMovieTimeScale: " +
      "shouldOptimizeForNetworkUse setShouldOptimizeForNetworkUse: setMovieFragmentInterval: " +
      "setOverallDurationHint: canAddInput: addInput: canAddInputGroup: addInputGroup: " +
      "canApplyOutputSettings:forMediaType: startWriting startSessionAtSourceTime: " +
      "endSessionAtSourceTime: finishWriting finishWritingWithCompletionHandler: cancelWriting " +
      "dealloc",
    structures: "movieFragmentInterval overallDurationHint",
  },
  AVAssetWriterInput: {
    parent: "NSObject",
    class:
      "assetWriterInputWithMediaType:outputSettings: " +
      "assetWriterInputWithMediaType:outputSettings:sourceFormatHint:",
    instance:
      "initWithMediaType:outputSettings: initWithMediaType:outputSettings:sourceFormatHint: " +
      "mediaType outputSettings sourceFormatHint expectsMediaDataInRealTime " +
      "setExpectsMediaDataInRealTime: marksOutputTrackAsEnabled setMarksOutputTrackAsEnabled: " +
      "mediaTimeScale setMediaTimeScale: preferredVolume setPreferredVolume: languageCode " +
      "setLanguageCode: extendedLanguageTag setExtendedLanguageTag: setNaturalSize: " +
      "setTransform: metadata setMetadata: isReadyForMoreMediaData appendSampleBuffer: " +
      "markAsFinished requestMediaDataWhenReadyOnQueue:usingBlock: " +
      "canAddTrackAssociationWithTrackOfInput:type: addTrackAssociationWithTrackOfInput:type: " +
      "dealloc",
    structures: "naturalSize transform",
  },
  AVAssetWriterInputGroup: {
    parent: "AVMediaSelectionGroup",
    class: "assetWriterInputGroupWithInputs:defaultInput:",
    instance: "initWithInputs:defaultInput: inputs defaultInput options dealloc",
  },
  AVAssetWriterInputPixelBufferAdaptor: {
    parent: "NSObject",
    class: "assetWriterInputPixelBufferAdaptorWithAssetWriterInput:sourcePixelBufferAttributes:",
    instance:
      "initWithAssetWriterInput:sourcePixelBufferAttributes: assetWriterInput " +
      "sourcePixelBufferAttributes pixelBufferPool appendPixelBuffer:withPresentationTime: dealloc",
  },
};
