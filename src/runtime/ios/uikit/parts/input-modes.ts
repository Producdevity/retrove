import { WORD_BYTES } from "../../abi/scalars";
import type { ObjcCore } from "../../objc/core";
import type { GuestAccess } from "../../objc/guest-access";
import { installInstanceValues } from "../../objc/instance-values";
import type { ServiceHost } from "../../services/host";
import { structureMethod } from "../host";
import { emptyGetters } from "../../frameworks/helpers";

const MODE = "UITextInputMode";
const SELECTION = "UITextSelectionRect";
const PHRASE = "UIDictationPhrase";
const POPOVER_BACKGROUND = "UIPopoverBackgroundView";
const VIDEO_EDITOR = "UIVideoEditorController";
const NAVIGATION = "UINavigationController";
const INSETS_WORDS = 4;
const RECT_WORDS = 4;
/** Ten minutes, as iOS documents it. */
const VIDEO_SECONDS = 600;
const VIDEO_ERROR = 1;
const zeroed = (write: GuestAccess["write"], words: number) =>
  structureMethod((_self, _args, out) => {
    for (let word = 0; word < words; word++) write(out + word * WORD_BYTES, 0);
  });

/** UITextInputMode: the one keyboard a page has, in the browser's language. */
export function installInputModes(host: ServiceHost, language: () => string): void {
  host.hostClass(MODE, "NSObject");
  let mode = 0;
  const current = () => (mode ||= host.alloc(host.classNamed(MODE)));
  host.method(MODE, true, "currentInputMode", current);
  host.method(MODE, true, "activeInputModes", () => host.array([current()]));
  host.method(MODE, false, "primaryLanguage", () => host.string(language()));
}
/** Classes only the system or a subclass fills in. */
export function installAbstractViews(
  host: ServiceHost,
  { memory, registry }: Pick<ObjcCore, "memory" | "registry">,
): void {
  const { write } = memory;
  host.hostClass(SELECTION, "NSObject");
  registry.method(SELECTION, false, "rect", zeroed(write, RECT_WORDS));
  emptyGetters(host, SELECTION, "containsStart containsEnd isVertical writingDirection");
  host.hostClass(PHRASE, "NSObject");
  emptyGetters(host, PHRASE, "text alternativeInterpretations");
  host.hostClass(POPOVER_BACKGROUND, "UIView");
  installInstanceValues(
    host,
    POPOVER_BACKGROUND,
    { words: { arrowOffset: 0, arrowDirection: 0 } },
    (self) => host.deallocAs("UIView", self),
  );
  for (const selector of ["arrowBase", "arrowHeight"])
    host.method(POPOVER_BACKGROUND, true, selector, () => 0);
  host.method(POPOVER_BACKGROUND, true, "wantsDefaultContentAppearance", () => 1);
  registry.method(POPOVER_BACKGROUND, true, "contentViewInsets", zeroed(write, INSETS_WORDS));
}
/** UIVideoEditorController: a page cannot trim a movie, so none can be edited. */
export function installVideoEditor(host: ServiceHost): void {
  host.hostClass(VIDEO_EDITOR, NAVIGATION);
  host.method(VIDEO_EDITOR, true, "canEditVideoAtPath:", () => 0);
  const values = installInstanceValues(
    host,
    VIDEO_EDITOR,
    {
      objects: ["videoPath"],
      words: { delegate: 0, videoQuality: 1 },
      doubles: { videoMaximumDuration: VIDEO_SECONDS },
    },
    (self) => host.deallocAs(NAVIGATION, self),
  );
  host.method(VIDEO_EDITOR, false, "viewDidAppear:", (self) => {
    host.later(async () => {
      const delegate = values.get(self, "delegate");
      const error = host.error(VIDEO_ERROR, "UIVideoEditorErrorDomain");
      if (delegate)
        await host.send(delegate, "videoEditorController:didFailWithError:", [self, error], true);
      else await host.send(self, "dismissModalViewControllerAnimated:", [1]);
    });
  });
}
