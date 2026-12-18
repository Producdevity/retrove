import {
  AudioSessionSymbols as AudioSessionStrings,
  CATEGORY_NAMES,
  MODE_NAMES,
  Port,
} from "../../audio/units/session-model";

const NOTIFICATIONS = [
  "AVAudioSessionInterruptionNotification",
  "AVAudioSessionRouteChangeNotification",
  "AVAudioSessionMediaServicesWereLostNotification",
  "AVAudioSessionMediaServicesWereResetNotification",
] as const;
const KEYS = [
  "AVAudioSessionInterruptionTypeKey",
  "AVAudioSessionInterruptionOptionKey",
  "AVAudioSessionRouteChangeReasonKey",
  "AVAudioSessionRouteChangePreviousRouteKey",
] as const;

/** Exported NSString constants of AVAudioSession and the CFString ones of AudioSession. */
export const AudioSessionSymbols: Readonly<Record<string, string>> = {
  ...AudioSessionStrings,
  ...Object.fromEntries(
    [...CATEGORY_NAMES.values(), ...MODE_NAMES.values(), ...NOTIFICATIONS, ...KEYS].map((name) => [
      `_${name}`,
      name,
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(Port).map(([name, value]) => [`_AVAudioSessionPort${name}`, value]),
  ),
};
