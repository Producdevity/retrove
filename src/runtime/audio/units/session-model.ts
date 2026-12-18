import { tag } from "../files/audio-file-format";

/** AudioSessionPropertyID values from AudioSession.h. */
export const SessionProperty = {
  PreferredRate: tag("hwsr"),
  PreferredDuration: tag("iobd"),
  Category: tag("acat"),
  RouteChange: tag("roch"),
  CurrentRate: tag("chsr"),
  InputChannels: tag("chic"),
  OutputChannels: tag("choc"),
  OutputVolume: tag("chov"),
  InputLatency: tag("cilt"),
  OutputLatency: tag("colt"),
  CurrentDuration: tag("chbd"),
  OtherAudioPlaying: tag("othr"),
  OverrideRoute: tag("ovrd"),
  InputAvailable: tag("aiav"),
  ServerDied: tag("died"),
  Duck: tag("duck"),
  MixWithOthers: tag("cmix"),
  DefaultToSpeaker: tag("cspk"),
  BluetoothInput: tag("cblu"),
  InterruptionType: tag("type"),
  Mode: tag("mode"),
  InputSources: tag("srcs"),
  OutputDestinations: tag("dsts"),
  InputSource: tag("isrc"),
  OutputDestination: tag("odst"),
  InputGainAvailable: tag("igav"),
  InputGain: tag("igsc"),
  RouteDescription: tag("crar"),
  Route: tag("rout"),
} as const;

export const Category = {
  Ambient: tag("ambi"),
  SoloAmbient: tag("solo"),
  Playback: tag("medi"),
  Record: tag("reca"),
  PlayAndRecord: tag("plar"),
  AudioProcessing: tag("proc"),
  MultiRoute: tag("mult"),
  /** Deprecated names AudioSession.h maps onto Ambient and Playback. */
  UserInterfaceSoundEffects: tag("uifx"),
  LiveAudio: tag("live"),
} as const;

export const Mode = {
  Default: tag("dflt"),
  VoiceChat: tag("vcct"),
  VideoRecording: tag("vrcd"),
  Measurement: tag("msmt"),
  GameChat: tag("gmct"),
  MoviePlayback: tag("mvpb"),
  VideoChat: tag("vdct"),
} as const;

/** AVAudioSessionCategoryOptions. */
export const CategoryOption = {
  MixWithOthers: 1,
  DuckOthers: 2,
  AllowBluetooth: 4,
  DefaultToSpeaker: 8,
} as const;
const ALL_OPTIONS =
  CategoryOption.MixWithOthers |
  CategoryOption.DuckOthers |
  CategoryOption.AllowBluetooth |
  CategoryOption.DefaultToSpeaker;
const MIXABLE = CategoryOption.MixWithOthers | CategoryOption.DuckOthers;
/** The options each category accepts. */
export const CATEGORY_OPTIONS: ReadonlyMap<number, number> = new Map([
  [Category.Ambient, 0],
  [Category.SoloAmbient, 0],
  [Category.Playback, MIXABLE],
  [Category.MultiRoute, MIXABLE],
  [Category.Record, CategoryOption.AllowBluetooth],
  [Category.PlayAndRecord, ALL_OPTIONS],
  [Category.AudioProcessing, 0],
]);
export const KNOWN_OPTIONS = ALL_OPTIONS;

/** The AVAudioSession constant for each category. */
export const CATEGORY_NAMES: ReadonlyMap<number, string> = new Map([
  [Category.Ambient, "AVAudioSessionCategoryAmbient"],
  [Category.SoloAmbient, "AVAudioSessionCategorySoloAmbient"],
  [Category.Playback, "AVAudioSessionCategoryPlayback"],
  [Category.Record, "AVAudioSessionCategoryRecord"],
  [Category.PlayAndRecord, "AVAudioSessionCategoryPlayAndRecord"],
  [Category.AudioProcessing, "AVAudioSessionCategoryAudioProcessing"],
  [Category.MultiRoute, "AVAudioSessionCategoryMultiRoute"],
]);
export const MODE_NAMES: ReadonlyMap<number, string> = new Map([
  [Mode.Default, "AVAudioSessionModeDefault"],
  [Mode.VoiceChat, "AVAudioSessionModeVoiceChat"],
  [Mode.VideoRecording, "AVAudioSessionModeVideoRecording"],
  [Mode.Measurement, "AVAudioSessionModeMeasurement"],
  [Mode.GameChat, "AVAudioSessionModeGameChat"],
  [Mode.MoviePlayback, "AVAudioSessionModeMoviePlayback"],
  [Mode.VideoChat, "AVAudioSessionModeVideoChat"],
]);

/** Categories a mode other than the default and measurement is valid for. */
const MODE_CATEGORIES: ReadonlyMap<number, readonly number[]> = new Map([
  [Mode.VoiceChat, [Category.PlayAndRecord]],
  [Mode.VideoChat, [Category.PlayAndRecord]],
  [Mode.GameChat, [Category.PlayAndRecord]],
  [Mode.VideoRecording, [Category.PlayAndRecord, Category.Record]],
  [Mode.MoviePlayback, [Category.Playback]],
]);
export function modeFits(mode: number, category: number): boolean {
  return MODE_CATEGORIES.get(mode)?.includes(category) ?? true;
}

export function canonicalCategory(category: number): number {
  if (category === Category.UserInterfaceSoundEffects) return Category.Ambient;
  return category === Category.LiveAudio ? Category.Playback : category;
}

/** Port type strings shared by AudioSession's route constants and AVAudioSession's ports. */
export const Port = {
  BuiltInSpeaker: "Speaker",
  BuiltInReceiver: "Receiver",
  Headphones: "Headphones",
  LineOut: "LineOut",
  LineIn: "LineIn",
  BuiltInMic: "MicrophoneBuiltIn",
  HeadsetMic: "MicrophoneWired",
  BluetoothHFP: "BluetoothHFP",
  BluetoothA2DP: "BluetoothA2DPOutput",
  BluetoothLE: "BluetoothLE",
  USBAudio: "USBAudio",
  HDMI: "HDMIOutput",
  AirPlay: "AirPlay",
  CarAudio: "CarAudio",
} as const;
/** The only output a browser tab has. */
export const HARDWARE_OUTPUT = Port.BuiltInSpeaker;
export const HARDWARE_OUTPUT_CHANNELS = 2;

export const RouteKey = {
  Inputs: "RouteDetailedDescription_Inputs",
  Outputs: "RouteDetailedDescription_Outputs",
  Type: "RouteDetailedDescription_PortType",
  Reason: "OutputDeviceDidChange_Reason",
  Previous: "OutputDeviceDidChange_PreviousRouteDescription",
  Current: "OutputDeviceDidChange_CurrentRouteDescription",
} as const;
/** Exported CFStringRef constants of AudioSession.h. */
export const AudioSessionSymbols: Readonly<Record<string, string>> = {
  _kAudioSession_AudioRouteKey_Inputs: RouteKey.Inputs,
  _kAudioSession_AudioRouteKey_Outputs: RouteKey.Outputs,
  _kAudioSession_AudioRouteKey_Type: RouteKey.Type,
  _kAudioSession_RouteChangeKey_Reason: RouteKey.Reason,
  _kAudioSession_AudioRouteChangeKey_PreviousRouteDescription: RouteKey.Previous,
  _kAudioSession_AudioRouteChangeKey_CurrentRouteDescription: RouteKey.Current,
  _kAudioSession_InputSourceKey_ID: "InputSourceKey_ID",
  _kAudioSession_InputSourceKey_Description: "InputSourceKey_Description",
  _kAudioSession_OutputDestinationKey_ID: "OutputDestinationKey_ID",
  _kAudioSession_OutputDestinationKey_Description: "OutputDestinationKey_Description",
  _kAudioSessionInputRoute_LineIn: Port.LineIn,
  _kAudioSessionInputRoute_BuiltInMic: Port.BuiltInMic,
  _kAudioSessionInputRoute_HeadsetMic: Port.HeadsetMic,
  _kAudioSessionInputRoute_BluetoothHFP: Port.BluetoothHFP,
  _kAudioSessionInputRoute_USBAudio: Port.USBAudio,
  _kAudioSessionOutputRoute_LineOut: Port.LineOut,
  _kAudioSessionOutputRoute_Headphones: Port.Headphones,
  _kAudioSessionOutputRoute_BluetoothHFP: Port.BluetoothHFP,
  _kAudioSessionOutputRoute_BluetoothA2DP: Port.BluetoothA2DP,
  _kAudioSessionOutputRoute_BuiltInReceiver: Port.BuiltInReceiver,
  _kAudioSessionOutputRoute_BuiltInSpeaker: Port.BuiltInSpeaker,
  _kAudioSessionOutputRoute_USBAudio: Port.USBAudio,
  _kAudioSessionOutputRoute_HDMI: Port.HDMI,
  _kAudioSessionOutputRoute_AirPlay: Port.AirPlay,
};

/** What the Objective-C runtime lends the audio session for its Core Foundation values. */
export interface SessionObjects {
  /** A new owned string. */
  string(text: string): number;
  /** A new owned dictionary of the current route, in the format of AudioRouteDescription. */
  route(): number;
  /** A new owned empty array. */
  emptyArray(): number;
}

/** The facts about the output a session reports. */
export interface SessionHardware {
  readonly rate: number;
  readonly channels: number;
  readonly latency: number;
}
