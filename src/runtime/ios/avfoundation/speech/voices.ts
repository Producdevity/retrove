const VOICES_WAIT = 1000;

/** A language as BCP 47 writes it; some browsers put an underscore in it. */
const plainLanguage = (lang: string): string => lang.replaceAll("_", "-");

/** The voices of the browser, which some browsers list only a moment after the first question. */
export async function browserVoices(
  speech: SpeechSynthesis | undefined,
): Promise<readonly SpeechSynthesisVoice[]> {
  if (!speech) return [];
  const known = speech.getVoices();
  if (known.length) return known;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, VOICES_WAIT);
    speech.addEventListener(
      "voiceschanged",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
  return speech.getVoices();
}
export const languages = (voices: readonly SpeechSynthesisVoice[]): string[] =>
  [...new Set(voices.map(({ lang }) => plainLanguage(lang)))].sort();

/** The voice for a language, preferably one that needs no network. */
export function voiceFor(
  voices: readonly SpeechSynthesisVoice[],
  language: string,
): SpeechSynthesisVoice | undefined {
  const fitting = voices.filter(
    ({ lang }) => plainLanguage(lang).toLowerCase() === language.toLowerCase(),
  );
  return (
    fitting.find((voice) => voice.default) ??
    fitting.find((voice) => voice.localService) ??
    fitting[0]
  );
}
