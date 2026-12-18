import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { holdCopy, replyLater, type ServiceHost } from "./host";

const CLASS = "UIActivityViewController";
const PARENT = "UIViewController";
const EXCLUDED = "excludedActivityTypes";
/** The exported UIActivityType strings, which are not named after their constants. */
export const ActivitySymbols: Readonly<Record<string, string>> = Object.fromEntries(
  [
    ["PostToFacebook", "PostToFacebook"],
    ["PostToTwitter", "PostToTwitter"],
    ["PostToWeibo", "PostToWeibo"],
    ["Message", "Message"],
    ["Mail", "Mail"],
    ["Print", "Print"],
    ["CopyToPasteboard", "CopyToPasteboard"],
    ["AssignToContact", "AssignToContact"],
    ["SaveToCameraRoll", "SaveToCameraRoll"],
    ["AddToReadingList", "AddToReadingList"],
    ["PostToFlickr", "PostToFlickr"],
    ["PostToVimeo", "PostToVimeo"],
    ["PostToTencentWeibo", "TencentWeibo"],
    ["AirDrop", "AirDrop"],
  ].map(([name, value]) => [`_UIActivityType${name}`, `com.apple.UIKit.activity.${value}`]),
);

/**
 * The share sheet on a device with no sharing targets: it keeps its items and exclusions, and
 * once shown it is dismissed, telling the completion handler that no activity ran.
 */
export function installActivityView(host: ServiceHost): void {
  host.hostClass(CLASS, PARENT);
  const handlers = new Map<number, number>();
  const replace = async (self: number, handler: number): Promise<void> => {
    const old = handlers.get(self) ?? 0;
    if (handler) handlers.set(self, handler);
    else handlers.delete(self);
    if (old) await host.releaseBlock(old);
  };
  const values = installInstanceValues(
    host,
    CLASS,
    { objects: ["activityItems", "applicationActivities"] },
    async (self) => {
      await replace(self, 0);
      await host.deallocAs(PARENT, self);
    },
  );
  host.method(CLASS, false, "initWithActivityItems:applicationActivities:", async (self, args) => {
    await values.hold(self, "activityItems", args(Argument.First));
    await values.hold(self, "applicationActivities", args(Argument.Second));
    return self;
  });
  host.method(CLASS, false, EXCLUDED, (self) => values.get(self, EXCLUDED));
  host.method(CLASS, false, "setExcludedActivityTypes:", (self, args) =>
    holdCopy(host, values, self, EXCLUDED, args(Argument.First)),
  );
  host.method(CLASS, false, "completionHandler", (self) => handlers.get(self) ?? 0);
  host.method(CLASS, false, "setCompletionHandler:", async (self, args) => {
    const block = args(Argument.First);
    await replace(self, block ? await host.copyBlock(block) : 0);
  });
  host.method(CLASS, false, "viewDidAppear:", (self) => {
    host.later(async () => {
      await host.send(self, "dismissModalViewControllerAnimated:", [1]);
      const handler = handlers.get(self) ?? 0;
      if (handler) await replyLater(host, handler, () => [0, 0]);
    });
  });
}
