import { Argument } from "../../objc/host";
import { WORD_BYTES } from "../../abi/scalars";
import { objectResult, structureMethod } from "../host";
import { RECT_WORDS } from "./constants";
import type { InputContext } from "./context";

/**
 * Placeholders and dictation. This device never records speech, so no placeholder is ever
 * handed out and the recording callbacks have nothing to end; only a result an app delivers
 * itself is inserted.
 */
export function installDictationMethods(c: InputContext): void {
  const { host, method } = c;
  method("insertTextPlaceholderWithSize:", () => 0);
  method("removeTextPlaceholder:", () => undefined);
  method("dictationRecordingDidEnd", () => undefined);
  method("dictationRecognitionFailed", () => undefined);
  method("insertDictationResultPlaceholder", () => 0);
  method("removeDictationResultPlaceholder:willInsertResult:", () => undefined);
  host.structure(
    c.className,
    false,
    "frameForDictationResultPlaceholder:",
    structureMethod((_self, _args, destination) => {
      for (let word = 0; word < RECT_WORDS; word++) host.write(destination + word * WORD_BYTES, 0);
    }),
  );
  method("insertDictationResult:", async (self, args) => {
    const phrases = args(Argument.First);
    if (!phrases) return;
    const count = Number(await host.send(phrases, "count"));
    let text = "";
    for (let index = 0; index < count; index++) {
      const phrase = objectResult(await host.send(phrases, "objectAtIndex:", [index]));
      const part = objectResult(await host.send(phrase, "text"));
      if (part) text += host.text(part);
    }
    if (text) await host.send(self, "insertText:", [host.string(text)]);
  });
}
