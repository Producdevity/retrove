import type { DeferredClasses } from "../../frameworks/deferred";

/** Speech, which the voices of the browser speak. */
export const SpeechClasses: DeferredClasses = {
  AVSpeechSynthesisVoice: {
    parent: "NSObject",
    class: "speechVoices currentLanguageCode voiceWithLanguage:",
    instance: "language dealloc",
  },
  AVSpeechUtterance: {
    parent: "NSObject",
    class: "speechUtteranceWithString:",
    instance:
      "initWithString: speechString voice setVoice: rate setRate: pitchMultiplier " +
      "setPitchMultiplier: volume setVolume: preUtteranceDelay setPreUtteranceDelay: " +
      "postUtteranceDelay setPostUtteranceDelay: dealloc",
  },
  AVSpeechSynthesizer: {
    parent: "NSObject",
    instance:
      "delegate setDelegate: isSpeaking isPaused speakUtterance: stopSpeakingAtBoundary: " +
      "pauseSpeakingAtBoundary: continueSpeaking dealloc",
  },
};
