import type { ObjcCore } from "../../objc/core";
import { Argument, type HostMethod } from "../../objc/host";
import { installInstanceValues } from "../../objc/instance-values";
import { holdCopy, type ServiceHost } from "../../services/host";
import { structureMethod } from "../host";

const PROVIDER = "UIActivityItemProvider";
const PLACEHOLDER = "placeholderItem";
const ITEM = "generatedItem";

/**
 * UIActivityItemProvider, an operation that makes a shared item when an activity asks for it. No
 * activity ever does here, so its item exists only once the app itself runs the operation.
 */
export function installItemProvider(host: ServiceHost): void {
  const OPERATION = "NSOperation";
  host.hostClass(PROVIDER, OPERATION);
  const values = installInstanceValues(host, PROVIDER, {}, (self) =>
    host.deallocAs(OPERATION, self),
  );
  const method = (selector: string, body: HostMethod) =>
    host.method(PROVIDER, false, selector, body);
  method("initWithPlaceholderItem:", async (self, args) => {
    await host.send(self, "init");
    await values.hold(self, PLACEHOLDER, args(Argument.First));
    return self;
  });
  method(PLACEHOLDER, (self) => values.get(self, PLACEHOLDER));
  method("activityViewControllerPlaceholderItem:", (self) => host.send(self, PLACEHOLDER));
  method("activityViewController:itemForActivityType:", (self) => values.get(self, ITEM));
  method("activityType", () => 0);
  method("item", (self) => values.get(self, PLACEHOLDER));
  for (const selector of [
    "activityViewController:dataTypeIdentifierForActivityType:",
    "activityViewController:subjectForActivityType:",
  ])
    method(selector, () => host.string(""));
  method("activityViewController:thumbnailImageForActivityType:suggestedSize:", () => 0);
  method("main", async (self) => {
    const item = await host.send(self, "item");
    await values.hold(self, ITEM, typeof item === "number" ? item : 0);
  });
}

const CHECKER = "UITextChecker";
const NOT_FOUND = 0x7fff_ffff;
const IGNORED = "ignoredWords";

/**
 * UITextChecker on a device with no dictionary: a page cannot ask the browser about spelling. It
 * offers no language, so it finds nothing misspelled; words an app teaches it are kept.
 */
export function installTextChecker(
  host: ServiceHost,
  { memory, registry }: Pick<ObjcCore, "memory" | "registry">,
): void {
  host.hostClass(CHECKER, "NSObject");
  const values = installInstanceValues(host, CHECKER, {});
  const learned = new Set<string>();
  const word = (pointer: number) => (pointer ? host.text(pointer) : "");
  host.method(CHECKER, true, "availableLanguages", () => host.array([]));
  host.method(CHECKER, true, "learnWord:", (_self, args) => {
    learned.add(word(args(Argument.First)));
  });
  host.method(CHECKER, true, "unlearnWord:", (_self, args) => {
    learned.delete(word(args(Argument.First)));
  });
  host.method(CHECKER, true, "hasLearnedWord:", (_self, args) =>
    Number(learned.has(word(args(Argument.First)))),
  );
  registry.method(
    CHECKER,
    false,
    "rangeOfMisspelledWordInString:range:startingAt:wrap:language:",
    structureMethod((_self, _args, out) => {
      memory.write(out, NOT_FOUND);
      memory.write(out + Uint32Array.BYTES_PER_ELEMENT, 0);
    }),
  );
  for (const selector of [
    "guessesForWordRange:inString:language:",
    "completionsForPartialWordRange:inString:language:",
  ])
    host.method(CHECKER, false, selector, () => host.array([]));
  host.method(CHECKER, false, IGNORED, (self) => values.get(self, IGNORED) || host.array([]));
  host.method(CHECKER, false, "setIgnoredWords:", (self, args) =>
    holdCopy(host, values, self, IGNORED, args(Argument.First)),
  );
  host.method(CHECKER, false, "ignoreWord:", async (self, args) => {
    const next = await host.send(
      values.get(self, IGNORED) || host.array([]),
      "arrayByAddingObject:",
      [args(Argument.First)],
    );
    await holdCopy(host, values, self, IGNORED, typeof next === "number" ? next : 0);
  });
}
