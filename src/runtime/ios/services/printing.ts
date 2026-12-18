import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { replyLater, type ServiceHost } from "./host";

const CLASS = "UIPrintInteractionController";
const PRINT_ERROR_DOMAIN = "UIPrintErrorDomain";
/** UIPrintingNotAvailableError. */
const NOT_AVAILABLE = 1;
/** A CGRect takes four argument words, then the view and the animated flag. */
const RECT_HANDLER = Argument.Sixth + 1;
/** The ways to start printing, with the position of their completion handler among the arguments. */
const PRESENTERS = [
  ["presentAnimated:completionHandler:", Argument.Second],
  ["presentFromBarButtonItem:animated:completionHandler:", Argument.Third],
  ["presentFromRect:inView:animated:completionHandler:", RECT_HANDLER],
  ["printToPrinter:completionHandler:", Argument.Second],
] as const;

/**
 * AirPrint on a device with no printers: the controller keeps what the app sets, nothing can be
 * printed, and a request to print is refused and reported to its completion handler.
 */
export function installPrinting(host: ServiceHost): void {
  host.hostClass(CLASS, "NSObject");
  let shared = 0;
  host.method(CLASS, true, "sharedPrintController", () => {
    shared ||= host.alloc(host.classNamed(CLASS));
    return shared;
  });
  host.method(CLASS, true, "isPrintingAvailable", () => 0);
  host.method(CLASS, true, "canPrintData:", () => 0);
  host.method(CLASS, true, "canPrintURL:", () => 0);
  host.method(CLASS, true, "printableUTIs", () => host.send(host.classNamed("NSSet"), "set"));
  installInstanceValues(host, CLASS, {
    objects: ["printInfo", "printFormatter", "printPageRenderer", "printingItem", "printingItems"],
    words: { delegate: 0, showsPageRange: 0, showsNumberOfCopies: 1 },
  });
  host.method(CLASS, false, "printPaper", () => 0);
  host.method(CLASS, false, "dismissAnimated:", () => undefined);
  for (const [selector, handler] of PRESENTERS)
    host.method(CLASS, false, selector, async (self, args) => {
      await replyLater(host, args(handler), () => [
        self,
        0,
        host.error(NOT_AVAILABLE, PRINT_ERROR_DOMAIN),
      ]);
      return 0;
    });
}
