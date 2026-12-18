import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { holdCopy, type ServiceHost } from "./host";
import { identifierForTag, TagClass } from "./uniform-types";

const CLASS = "UIDocumentInteractionController";
/** The ways to show the controller, which never has an app to hand a document to. */
const PRESENTERS = [
  "presentOpenInMenuFromRect:inView:animated:",
  "presentOpenInMenuFromBarButtonItem:animated:",
  "presentOptionsMenuFromRect:inView:animated:",
  "presentOptionsMenuFromBarButtonItem:animated:",
  "presentPreviewAnimated:",
] as const;

/**
 * UIDocumentInteractionController on a device with no other apps: it describes its document, but
 * no menu or preview can be shown, so the presenting methods answer NO and tell no delegate.
 */
export function installDocumentInteraction(host: ServiceHost): void {
  host.hostClass(CLASS, "NSObject");
  const values = installInstanceValues(host, CLASS, {
    objects: ["URL", "annotation"],
    words: { delegate: 0 },
  });
  host.method(CLASS, true, "interactionControllerWithURL:", async (_, args) => {
    const controller = host.autorelease(host.alloc(host.classNamed(CLASS)));
    await values.hold(controller, "URL", args(Argument.First));
    return controller;
  });
  host.method(CLASS, false, "init", (self) => self);
  for (const [name, derive] of [
    ["name", (url: number) => host.send(url, "lastPathComponent")],
    ["UTI", (url: number) => derived(host, url)],
  ] as const) {
    host.method(CLASS, false, name, async (self) => {
      const stored = values.get(self, name),
        url = values.get(self, "URL");
      return stored || (url ? derive(url) : 0);
    });
    host.method(
      CLASS,
      false,
      `set${name.slice(0, 1).toUpperCase()}${name.slice(1)}:`,
      (self, args) => holdCopy(host, values, self, name, args(Argument.First)),
    );
  }
  for (const selector of PRESENTERS) host.method(CLASS, false, selector, () => 0);
  for (const selector of ["icons", "gestureRecognizers"])
    host.method(CLASS, false, selector, () => host.array([]));
  for (const selector of ["dismissMenuAnimated:", "dismissPreviewAnimated:"])
    host.method(CLASS, false, selector, () => undefined);
}

/** The type the document's file extension names. */
async function derived(host: ServiceHost, url: number): Promise<number> {
  const extension = host.text(Number(await host.send(url, "pathExtension")));
  return extension ? host.string(identifierForTag(TagClass.FilenameExtension, extension)) : 0;
}
