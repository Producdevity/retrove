import keys from "./key-names.json";
import metadata from "./metadata-names.json";

/** Starts every key of QuickTime metadata. */
export const QUICKTIME = "com.apple.quicktime.";
/** NSString constants for settings, file types and metadata, by symbol. */
export const AvKeySymbols: Readonly<Record<string, string>> = Object.fromEntries([
  ...keys.own.map((name) => [`_AV${name}`, `AV${name}`] as const),
  ...Object.entries(keys.named).map(([name, value]) => [`_AV${name}`, value] as const),
  ...Object.entries(metadata).flatMap(([prefix, values]) =>
    Object.entries(values).map(([name, value]) => {
      const spelled = prefix === "AVMetadataQuickTimeMetadataKey" ? `${QUICKTIME}${value}` : value;
      return [`_${prefix}${name}`, spelled] as const;
    }),
  ),
]);

/** The slowest, usual and fastest rate of speech. */
export const SpeechRate = { Minimum: 0, Default: 0.5, Maximum: 1 } as const;
const GREATEST_FLOAT = 3.4028234663852886e38;
export const AvFloatSymbols: Readonly<Record<string, readonly number[]>> = {
  _AVSpeechUtteranceMinimumSpeechRate: [SpeechRate.Minimum],
  _AVSpeechUtteranceDefaultSpeechRate: [SpeechRate.Default],
  _AVSpeechUtteranceMaximumSpeechRate: [SpeechRate.Maximum],
  _AVCaptureMaxAvailableTorchLevel: [GREATEST_FLOAT],
};
/** Zero as the start of an animation means now, so an export uses this instead. */
export const BEGIN_TIME_AT_ZERO = 1e-100;
