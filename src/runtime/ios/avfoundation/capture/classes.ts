import type { DeferredClasses } from "../../frameworks/deferred";

const NSOBJECT = "NSObject";
/**
 * What an app sets up around a camera or microphone. The classes without methods are those of
 * objects that only a device brings about, so none of them exists here; apps still name them.
 */
export const CaptureClasses: DeferredClasses = {
  AVCaptureDeviceFormat: { parent: NSOBJECT },
  AVFrameRateRange: { parent: NSOBJECT },
  AVCaptureInputPort: { parent: NSOBJECT },
  AVCaptureConnection: { parent: NSOBJECT },
  AVCaptureAudioChannel: { parent: NSOBJECT },
  AVMetadataObject: { parent: NSOBJECT },
  AVMetadataFaceObject: { parent: "AVMetadataObject" },
  AVMetadataMachineReadableCodeObject: { parent: "AVMetadataObject" },
  AVCaptureOutput: {
    parent: NSOBJECT,
    instance:
      "connections connectionWithMediaType: transformedMetadataObjectForMetadataObject:connection:",
    structures: "metadataOutputRectOfInterestForRect: rectForMetadataOutputRectOfInterest:",
  },
  AVCaptureVideoDataOutput: {
    parent: "AVCaptureOutput",
    instance:
      "videoSettings setVideoSettings: alwaysDiscardsLateVideoFrames " +
      "setAlwaysDiscardsLateVideoFrames: setMinFrameDuration: sampleBufferDelegate " +
      "sampleBufferCallbackQueue setSampleBufferDelegate:queue: availableVideoCVPixelFormatTypes " +
      "availableVideoCodecTypes recommendedVideoSettingsForAssetWriterWithOutputFileType: dealloc",
    structures: "minFrameDuration",
  },
  AVCaptureAudioDataOutput: {
    parent: "AVCaptureOutput",
    instance:
      "sampleBufferDelegate sampleBufferCallbackQueue setSampleBufferDelegate:queue: " +
      "recommendedAudioSettingsForAssetWriterWithOutputFileType: dealloc",
  },
  AVCaptureStillImageOutput: {
    parent: "AVCaptureOutput",
    class: "jpegStillImageNSDataRepresentation:",
    instance:
      "outputSettings setOutputSettings: availableImageDataCVPixelFormatTypes " +
      "availableImageDataCodecTypes isCapturingStillImage isStillImageStabilizationSupported " +
      "isStillImageStabilizationActive automaticallyEnablesStillImageStabilizationWhenAvailable " +
      "setAutomaticallyEnablesStillImageStabilizationWhenAvailable: " +
      "captureStillImageAsynchronouslyFromConnection:completionHandler: dealloc",
  },
  AVCaptureFileOutput: {
    parent: "AVCaptureOutput",
    instance:
      "isRecording outputFileURL recordedFileSize stopRecording setMaxRecordedDuration: " +
      "maxRecordedFileSize setMaxRecordedFileSize: minFreeDiskSpaceLimit " +
      "setMinFreeDiskSpaceLimit: startRecordingToOutputFileURL:recordingDelegate: dealloc",
    structures: "recordedDuration maxRecordedDuration",
  },
  AVCaptureMovieFileOutput: {
    parent: "AVCaptureFileOutput",
    instance: "metadata setMetadata: setMovieFragmentInterval: dealloc",
    structures: "movieFragmentInterval",
  },
  AVCaptureMetadataOutput: {
    parent: "AVCaptureOutput",
    instance:
      "availableMetadataObjectTypes metadataObjectTypes setMetadataObjectTypes: " +
      "metadataObjectsDelegate metadataObjectsCallbackQueue " +
      "setMetadataObjectsDelegate:queue: setRectOfInterest: dealloc",
    structures: "rectOfInterest",
  },
};
