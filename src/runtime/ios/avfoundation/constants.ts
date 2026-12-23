export const AvClass = {
  Asset: "AVAsset",
  UrlAsset: "AVURLAsset",
  Track: "AVAssetTrack",
  Segment: "AVAssetTrackSegment",
  ItemTrack: "AVPlayerItemTrack",
  Item: "AVPlayerItem",
  Player: "AVPlayer",
  QueuePlayer: "AVQueuePlayer",
  Layer: "AVPlayerLayer",
  TimeObserver: "AVPlayerTimeObserver",
  CaptureDevice: "AVCaptureDevice",
  CaptureInput: "AVCaptureDeviceInput",
  CaptureSession: "AVCaptureSession",
  CapturePreview: "AVCaptureVideoPreviewLayer",
  Recorder: "AVAudioRecorder",
  Object: "NSObject",
  Value: "NSValue",
  CoreLayer: "CALayer",
} as const;

export const AV_ERROR_DOMAIN = "AVFoundationErrorDomain";
/** AVError codes. */
export const AvError = {
  Unknown: -11800,
  OutOfMemory: -11801,
  DeviceNotConnected: -11814,
  ExportFailed: -11820,
  DecodeFailed: -11821,
  InvalidSourceMedia: -11822,
  FileAlreadyExists: -11823,
  SegmentsNotContiguous: -11824,
  InvalidSegmentDuration: -11825,
  InvalidSegmentSourceStart: -11826,
  InvalidSegmentSourceDuration: -11827,
  FileFormatNotRecognized: -11828,
  FileFailedToParse: -11829,
  NoImageAtTime: -11832,
  DecoderNotFound: -11833,
  EncoderNotFound: -11834,
  OperationNotSupportedForAsset: -11838,
  InvalidVideoComposition: -11841,
  InvalidOutputExtension: -11843,
} as const;

export const ItemStatus = { Unknown: 0, ReadyToPlay: 1, Failed: 2 } as const;
export const PlayerStatus = ItemStatus;
export const KeyStatus = { Unknown: 0, Loading: 1, Loaded: 2, Failed: 3 } as const;
/** AVPlayerActionAtItemEnd. */
export const ActionAtItemEnd = { Advance: 0, Pause: 1, None: 2 } as const;
/** AVAuthorizationStatus. */
export const Authorization = { NotDetermined: 0, Restricted: 1, Denied: 2, Authorized: 3 } as const;

/** AVPlayer properties apps set and read back; none of them changes playback here. */
export const PLAYER_FLAGS = [
  { key: "allowsExternalPlayback", getter: "allowsExternalPlayback", initial: true },
  { key: "allowsAirPlayVideo", getter: "allowsAirPlayVideo", initial: true },
  {
    key: "usesAirPlayVideoWhileAirPlayScreenIsActive",
    getter: "usesAirPlayVideoWhileAirPlayScreenIsActive",
    initial: false,
  },
  {
    key: "usesExternalPlaybackWhileExternalScreenIsActive",
    getter: "usesExternalPlaybackWhileExternalScreenIsActive",
    initial: false,
  },
  { key: "closedCaptionDisplayEnabled", getter: "isClosedCaptionDisplayEnabled", initial: false },
  {
    key: "appliesMediaSelectionCriteriaAutomatically",
    getter: "appliesMediaSelectionCriteriaAutomatically",
    initial: true,
  },
] as const;

export const MediaType = {
  Video: "vide",
  Audio: "soun",
  Text: "text",
  ClosedCaption: "clcp",
  Subtitle: "sbtl",
  Timecode: "tmcd",
  Muxed: "muxx",
  Metadata: "meta",
} as const;
export const MediaTypeSymbols: Readonly<Record<string, string>> = {
  _AVMediaTypeVideo: MediaType.Video,
  _AVMediaTypeAudio: MediaType.Audio,
  _AVMediaTypeText: MediaType.Text,
  _AVMediaTypeClosedCaption: MediaType.ClosedCaption,
  _AVMediaTypeSubtitle: MediaType.Subtitle,
  _AVMediaTypeTimecode: MediaType.Timecode,
  _AVMediaTypeMuxed: MediaType.Muxed,
  _AVMediaTypeMetadata: MediaType.Metadata,
};

export const MediaCharacteristic = {
  Visual: "public.visual",
  Audible: "public.audible",
  Legible: "public.legible",
  FrameBased: "public.frame-based",
} as const;
/** The media type whose tracks carry each characteristic. */
export const CHARACTERISTIC_MEDIA_TYPES: Readonly<Record<string, string>> = {
  [MediaCharacteristic.Visual]: MediaType.Video,
  [MediaCharacteristic.Audible]: MediaType.Audio,
};

export const TimePitch = {
  LowQualityZeroLatency: "LowQualityZeroLatency",
  TimeDomain: "TimeDomain",
  Spectral: "Spectral",
  Varispeed: "Varispeed",
} as const;

export const Gravity = {
  ResizeAspect: "AVLayerVideoGravityResizeAspect",
  ResizeAspectFill: "AVLayerVideoGravityResizeAspectFill",
  Resize: "AVLayerVideoGravityResize",
} as const;
/** The CSS object-fit that draws each gravity. */
export const GRAVITY_FIT: Readonly<Record<string, string>> = {
  [Gravity.ResizeAspect]: "contain",
  [Gravity.ResizeAspectFill]: "cover",
  [Gravity.Resize]: "fill",
};

export const PlayerNotification = {
  DidPlayToEnd: "AVPlayerItemDidPlayToEndTimeNotification",
  FailedToPlayToEnd: "AVPlayerItemFailedToPlayToEndTimeNotification",
  Jumped: "AVPlayerItemTimeJumpedNotification",
  Stalled: "AVPlayerItemPlaybackStalledNotification",
} as const;
export const FAILED_TO_END_ERROR_KEY = "AVPlayerItemFailedToPlayToEndTimeErrorKey";

export const CapturePreset = [
  "AVCaptureSessionPresetPhoto",
  "AVCaptureSessionPresetHigh",
  "AVCaptureSessionPresetMedium",
  "AVCaptureSessionPresetLow",
  "AVCaptureSessionPreset352x288",
  "AVCaptureSessionPreset640x480",
  "AVCaptureSessionPreset1280x720",
  "AVCaptureSessionPreset1920x1080",
  "AVCaptureSessionPresetiFrame960x540",
  "AVCaptureSessionPresetiFrame1280x720",
] as const;
export const DEFAULT_PRESET = "AVCaptureSessionPresetHigh";
export const CaptureNotification = [
  "AVCaptureSessionRuntimeErrorNotification",
  "AVCaptureSessionDidStartRunningNotification",
  "AVCaptureSessionDidStopRunningNotification",
  "AVCaptureSessionWasInterruptedNotification",
  "AVCaptureSessionInterruptionEndedNotification",
] as const;

/** Keys an AVAssetTrack reports as loaded once its asset has loaded. */
export const TRACK_KEYS: readonly string[] = [
  "trackID",
  "mediaType",
  "enabled",
  "playable",
  "selfContained",
  "totalSampleDataLength",
  "naturalTimeScale",
  "estimatedDataRate",
  "languageCode",
  "extendedLanguageTag",
  "naturalSize",
  "preferredVolume",
  "preferredTransform",
  "nominalFrameRate",
  "minFrameDuration",
  "timeRange",
  "segments",
  "commonMetadata",
  "availableMetadataFormats",
  "formatDescriptions",
  "availableTrackAssociationTypes",
];

export const AssetKey = {
  Duration: "duration",
  Tracks: "tracks",
  Playable: "playable",
  NaturalSize: "naturalSize",
} as const;
export const ASSET_KEYS: readonly string[] = Object.values(AssetKey);

/** Exported NSString constants of AVFoundation; each holds its own name unless listed. */
export const AvFoundationSymbols: Readonly<Record<string, string>> = {
  ...MediaTypeSymbols,
  ...Object.fromEntries(Object.values(Gravity).map((name) => [`_${name}`, name])),
  ...Object.fromEntries(
    Object.entries(MediaCharacteristic).map(([name, value]) => [
      `_AVMediaCharacteristic${name}`,
      value,
    ]),
  ),
  ...Object.fromEntries(
    Object.values(TimePitch).map((name) => [`_AVAudioTimePitchAlgorithm${name}`, name]),
  ),
  ...Object.fromEntries(Object.values(PlayerNotification).map((name) => [`_${name}`, name])),
  ...Object.fromEntries(
    [...CapturePreset, ...CaptureNotification, FAILED_TO_END_ERROR_KEY].map((name) => [
      `_${name}`,
      name,
    ]),
  ),
  _AVFoundationErrorDomain: AV_ERROR_DOMAIN,
  _AVURLAssetPreferPreciseDurationAndTimingKey: "AVURLAssetPreferPreciseDurationAndTimingKey",
};

/** CMTime timescale for times read from a media element: the one video media uses. */
export const TIMESCALE = 600;
