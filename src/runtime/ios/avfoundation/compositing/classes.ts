import type { DeferredClasses } from "../../frameworks/deferred";

const COPIES = "copy copyWithZone: mutableCopy mutableCopyWithZone:";

/** The classes that say how video tracks are put together. */
export const CompositingClasses: DeferredClasses = {
  AVVideoComposition: {
    parent: "NSObject",
    class: "videoCompositionWithPropertiesOfAsset:",
    instance:
      `init ${COPIES} renderScale instructions animationTool customVideoCompositorClass ` +
      "isValidForAsset:timeRange:validationDelegate: dealloc",
    structures: "frameDuration renderSize",
  },
  AVMutableVideoComposition: {
    parent: "AVVideoComposition",
    class: "videoComposition videoCompositionWithPropertiesOfAsset:",
    instance:
      "setFrameDuration: setRenderSize: setRenderScale: setInstructions: setAnimationTool: " +
      "setCustomVideoCompositorClass:",
  },
  AVVideoCompositionInstruction: {
    parent: "NSObject",
    instance:
      `init ${COPIES} backgroundColor layerInstructions enablePostProcessing ` +
      "requiredSourceTrackIDs passthroughTrackID containsTweening dealloc",
    structures: "timeRange",
  },
  AVMutableVideoCompositionInstruction: {
    parent: "AVVideoCompositionInstruction",
    class: "videoCompositionInstruction",
    instance: "setTimeRange: setBackgroundColor: setLayerInstructions: setEnablePostProcessing:",
  },
  AVVideoCompositionLayerInstruction: {
    parent: "NSObject",
    instance:
      `init ${COPIES} trackID getOpacityRampForTime:startOpacity:endOpacity:timeRange: ` +
      "getTransformRampForTime:startTransform:endTransform:timeRange: " +
      "getCropRectangleRampForTime:startCropRectangle:endCropRectangle:timeRange: dealloc",
  },
  AVMutableVideoCompositionLayerInstruction: {
    parent: "AVVideoCompositionLayerInstruction",
    class: "videoCompositionLayerInstruction videoCompositionLayerInstructionWithAssetTrack:",
    instance:
      "setTrackID: setOpacity:atTime: setTransform:atTime: setCropRectangle:atTime: " +
      "setOpacityRampFromStartOpacity:toEndOpacity:timeRange: " +
      "setTransformRampFromStartTransform:toEndTransform:timeRange: " +
      "setCropRectangleRampFromStartCropRectangle:toEndCropRectangle:timeRange:",
  },
  AVVideoCompositionCoreAnimationTool: {
    parent: "NSObject",
    class:
      "videoCompositionCoreAnimationToolWithAdditionalLayer:asTrackID: " +
      "videoCompositionCoreAnimationToolWithPostProcessingAsVideoLayer:inLayer: " +
      "videoCompositionCoreAnimationToolWithPostProcessingAsVideoLayers:inLayer:",
  },
};
