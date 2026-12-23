import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { selfNamed, type FrameworkExports, type FrameworkHost } from "../../frameworks/framework";
import { Argument } from "../../objc/host";
import { installInstanceValues } from "../../objc/instance-values";
import { structureSender } from "../../objc/structure-send";
import type { ServiceHost } from "../../services/host";
import { DocumentStore } from "./document-store";
import { Documents } from "./documents";
import { installAbstractViews, installInputModes, installVideoEditor } from "./input-modes";
import { installItemProvider, installTextChecker } from "./item-provider";
import { installSearchDisplay } from "./search-display";

const DEFAULT_LANGUAGE = "en-US";
const SPLIT = "UISplitViewController";
const CONTROLLER = "UIViewController";

/** UISplitViewController on an iPhone, where creating one raises before iOS 8. */
function installSplitView(host: ServiceHost): void {
  host.hostClass(SPLIT, CONTROLLER);
  installInstanceValues(
    host,
    SPLIT,
    { objects: ["viewControllers"], words: { delegate: 0, presentsWithGesture: 1 } },
    (self) => host.deallocAs(CONTROLLER, self),
  );
  for (const selector of ["init", "initWithNibName:bundle:", "initWithCoder:"])
    host.method(SPLIT, false, selector, () => {
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "UISplitViewController is only supported when running under UIUserInterfaceIdiomPad",
      );
    });
}

/** The parts of UIKit few games use: documents, search results, text checking and other small ones. */
export function install({ core, service: host }: FrameworkHost): FrameworkExports {
  const { registry } = core;
  installItemProvider(host);
  installTextChecker(host, core);
  installInputModes(host, () => globalThis.navigator?.language ?? DEFAULT_LANGUAGE);
  installAbstractViews(host, core);
  installVideoEditor(host);
  installSplitView(host);
  installSearchDisplay(host, structureSender(core), () => {
    const method = registry.lookup(host.classNamed("UISearchDisplayController"), "dealloc");
    return async (self) => {
      if (typeof method === "function" && !("stret" in method))
        await method(self, () => Argument.First);
    };
  });
  new Documents(new DocumentStore(core, host)).install();
  return { strings: new Map(selfNamed("UIDocumentStateChangedNotification")) };
}
