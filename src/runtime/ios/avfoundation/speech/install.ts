import { floatBits, floatFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { GuestRaise } from "../../objc/guest-raise";
import type { InstallMethods } from "../../frameworks/deferred";
import { installInstanceValues } from "../../objc/instance-values";
import type { InstanceValues } from "../../objc/instance-values";
import { pointerResult } from "../../objc/runtime-types";
import { delegateAccessors } from "../../services/host";
import type { AvHost } from "../host";
import { INVALID_ARGUMENT, Instances } from "../reading/instances";
import { SpeechRate } from "../symbols/exported";
import { Speaker } from "./speaker";
import type { SpeechEvent, SpokenText } from "./speaker";
import { browserVoices, languages } from "./voices";

const VOICE = "AVSpeechSynthesisVoice";
const UTTERANCE = "AVSpeechUtterance";
const SYNTHESIZER = "AVSpeechSynthesizer";
/** What the browser calls the usual and the fastest useful rate, and how low it goes. */
const BrowserRate = { Slowest: 0.1, Usual: 1, Fastest: 4 } as const;
const Pitch = { Lowest: 0.5, Highest: 2 } as const;
const Told = {
  start: "speechSynthesizer:didStartSpeechUtterance:",
  finish: "speechSynthesizer:didFinishSpeechUtterance:",
  pause: "speechSynthesizer:didPauseSpeechUtterance:",
  continue: "speechSynthesizer:didContinueSpeechUtterance:",
  cancel: "speechSynthesizer:didCancelSpeechUtterance:",
  drop: undefined,
  word: "speechSynthesizer:willSpeakRangeOfSpeechString:utterance:",
} as const;

/** The events after which a synthesizer has nothing more to do with an utterance. */
const LAST: readonly SpeechEvent["kind"][] = ["finish", "cancel", "drop"];

const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
function browserRate(rate: number): number {
  const { Default, Maximum } = SpeechRate,
    { Slowest, Usual, Fastest } = BrowserRate;
  return rate <= Default
    ? Math.max(Slowest, rate / Default)
    : Usual + ((Math.min(rate, Maximum) - Default) / (Maximum - Default)) * (Fastest - Usual);
}

function installVoices(host: AvHost, speech: SpeechSynthesis | undefined): Instances<string> {
  const states = new Instances<string>(VOICE),
    known = new Map<string, number>();
  const voice = (language: string) => {
    const pointer = known.get(language) ?? states.add(host.alloc(host.classNamed(VOICE)), language);
    known.set(language, pointer);
    return pointer;
  };
  const current = async () => {
    const list = pointerResult(await host.send(host.classNamed("NSLocale"), "preferredLanguages")),
      first = pointerResult(await host.send(list, "firstObject"));
    return first ? host.text(first) : navigator.language;
  };
  /** The full code of a language such as `en`, for which the browser may have several voices. */
  const spelled = (all: readonly string[], wanted: string) =>
    all.find((code) => code.toLowerCase() === wanted.toLowerCase()) ??
    [navigator.language, ...all].find(
      (code) => all.includes(code) && code.split("-")[0] === wanted,
    );
  host.method(VOICE, true, "speechVoices", async () =>
    host.array(languages(await browserVoices(speech)).map(voice)),
  );
  host.method(VOICE, true, "currentLanguageCode", async () => {
    const wanted = await current(),
      all = languages(await browserVoices(speech));
    return host.string(spelled(all, wanted) ?? wanted);
  });
  host.method(VOICE, true, "voiceWithLanguage:", async (_klass, args) => {
    const asked = args(Argument.First),
      wanted = asked ? host.text(asked) : await current(),
      found = spelled(languages(await browserVoices(speech)), wanted);
    return found === undefined ? 0 : voice(found);
  });
  host.method(VOICE, false, "language", (self) => host.string(states.get(self)));
  host.method(VOICE, false, "dealloc", (self) => {
    states.take(self);
    host.destroy(self);
  });
  return states;
}

function installUtterances(host: AvHost): InstanceValues {
  const texts = new Map<number, number>();
  const values = installInstanceValues(
    host,
    UTTERANCE,
    {
      objects: ["voice"],
      words: {
        rate: floatBits(SpeechRate.Default),
        pitchMultiplier: floatBits(1),
        volume: floatBits(1),
      },
      doubles: { preUtteranceDelay: 0, postUtteranceDelay: 0 },
    },
    async (self) => {
      const text = texts.get(self);
      texts.delete(self);
      if (text) await host.release(text);
      host.destroy(self);
    },
  );
  const fill = async (self: number, text: number) => {
    texts.set(self, text ? pointerResult(await host.send(text, "copy")) : 0);
    return self;
  };
  host.method(UTTERANCE, false, "initWithString:", (self, args) => fill(self, args(0)));
  host.method(UTTERANCE, true, "speechUtteranceWithString:", async (klass, args) => {
    const text = args(Argument.First);
    return host.autorelease(await fill(host.alloc(klass), text));
  });
  host.method(UTTERANCE, false, "speechString", (self) => texts.get(self) ?? 0);
  return values;
}

/** Registers AVSpeechSynthesizer and what it speaks. */
export const installSpeech =
  (platform: AvHost): InstallMethods =>
  (sink) => {
    const host = { ...platform, ...sink },
      speech = "speechSynthesis" in globalThis ? globalThis.speechSynthesis : undefined,
      voices = installVoices(host, speech),
      utterances = installUtterances(host),
      delegates = new Map<number, number>(),
      spoken = new Set<number>(),
      speaker = new Speaker({
        speech,
        events: globalThis,
        needTap: (needed) => host.resume.set(speech, needed),
        note: (message) => host.note(message),
      });
    const method = (selector: string, implementation: HostMethod) =>
      host.method(SYNTHESIZER, false, selector, implementation);
    const read = (self: number, text: string): SpokenText => {
      const float = (name: string) => floatFromBits(utterances.get(self, name)),
        voice = utterances.get(self, "voice");
      return {
        text,
        language: (voice && voices.find(voice)) || "",
        rate: browserRate(float("rate")),
        pitch: between(float("pitchMultiplier"), Pitch.Lowest, Pitch.Highest),
        volume: between(float("volume"), 0, 1),
        before: utterances.double(self, "preUtteranceDelay"),
        after: utterances.double(self, "postUtteranceDelay"),
      };
    };
    const tell = (self: number, utterance: number, event: SpeechEvent) =>
      host.later(async () => {
        const delegate = delegates.get(self),
          selector = Told[event.kind],
          range = event.kind === "word" ? [event.at, event.length] : [];
        if (delegate && selector)
          await host.send(delegate, selector, [self, ...range, utterance], true);
        if (LAST.includes(event.kind)) await host.release(utterance);
      });
    delegateAccessors(host, SYNTHESIZER, delegates);
    method("isSpeaking", (self) => Number(speaker.isSpeaking(self)));
    method("isPaused", (self) => Number(speaker.isPaused(self)));
    method("speakUtterance:", async (self, args) => {
      const utterance = args(Argument.First);
      if (!utterance)
        throw new GuestRaise(INVALID_ARGUMENT, "The utterance to speak must not be nil");
      if (spoken.has(utterance))
        throw new GuestRaise(INVALID_ARGUMENT, "An AVSpeechUtterance shall not be enqueued twice");
      const text = pointerResult(await host.send(utterance, "speechString"));
      spoken.add(host.retain(utterance));
      speaker.add({
        owner: self,
        spoken: read(utterance, text ? host.text(text) : ""),
        tell: (event) => {
          if (LAST.includes(event.kind)) spoken.delete(utterance);
          tell(self, utterance, event);
        },
      });
    });
    method("stopSpeakingAtBoundary:", (self, args) =>
      Number(speaker.stop(self, args(Argument.First) !== 0)),
    );
    method("pauseSpeakingAtBoundary:", (self, args) =>
      Number(speaker.pause(self, args(Argument.First) !== 0)),
    );
    method("continueSpeaking", (self) => Number(speaker.resume(self)));
    method("dealloc", (self) => {
      delegates.delete(self);
      speaker.stop(self, false);
      host.destroy(self);
    });
  };
