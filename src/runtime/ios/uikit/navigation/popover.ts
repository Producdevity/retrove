import { WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { installInstanceValues } from "../../objc/instance-values";
import { structureMethod } from "../host";
import type { NavigationHost } from "./host";

const CLASS = "UIPopoverController";
const INVALID_ARGUMENT = "NSInvalidArgumentException";
const Size = { Width: "contentWidth", Height: "contentHeight" } as const;

/** UIPopoverController on an iPhone, where creating or presenting one raises before iOS 9. */
export function installPopovers(host: NavigationHost): void {
  host.hostClass(CLASS, "NSObject");
  const values = installInstanceValues(host, CLASS, {
    objects: ["contentViewController", "passthroughViews", "backgroundColor"],
    words: { delegate: 0 },
  });
  const raise = (selector: string) =>
    host.method(CLASS, false, selector, () =>
      host.send(host.classNamed("NSException"), "raise:format:", [
        host.string(INVALID_ARGUMENT),
        host.string(
          `-[${CLASS} ${selector}] called when not running under UIUserInterfaceIdiomPad.`,
        ),
      ]),
    );
  raise("initWithContentViewController:");
  raise("presentPopoverFromRect:inView:permittedArrowDirections:animated:");
  raise("presentPopoverFromBarButtonItem:permittedArrowDirections:animated:");
  host.method(CLASS, false, "dismissPopoverAnimated:", () => undefined);
  host.method(CLASS, false, "isPopoverVisible", () => 0);
  for (const selector of ["setPopoverContentSize:", "setPopoverContentSize:animated:"])
    host.method(CLASS, false, selector, (self, args) => {
      values.set(self, Size.Width, args(Argument.First));
      values.set(self, Size.Height, args(Argument.Second));
    });
  host.structure(
    CLASS,
    false,
    "popoverContentSize",
    structureMethod((self, _args, destination) => {
      host.write(destination, values.get(self, Size.Width));
      host.write(destination + WORD_BYTES, values.get(self, Size.Height));
    }),
  );
}
