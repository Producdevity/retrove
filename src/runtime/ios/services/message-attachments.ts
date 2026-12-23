import type { ServiceHost } from "./host";

const URL_KEY = "MFMessageComposeViewControllerAttachmentURL";
const NAME_KEY = "MFMessageComposeViewControllerAttachmentAlternateFilename";
const AVAILABILITY = "MFMessageComposeViewControllerTextMessageAvailability";
/** Constants whose string is the symbol name itself. */
export const MessageSymbols: Readonly<Record<string, string>> = Object.fromEntries(
  [
    URL_KEY,
    NAME_KEY,
    `${AVAILABILITY}DidChangeNotification`,
    `${AVAILABILITY}Key`,
    "MFMailComposeErrorDomain",
  ].map((name) => [`_${name}`, name]),
);

/** Attachments of a message composer: a device without messaging takes none of any type. */
export function installMessageAttachments(host: ServiceHost, className: string): void {
  host.method(className, true, "isSupportedAttachmentUTI:", () => 0);
  for (const selector of [
    "addAttachmentURL:withAlternateFilename:",
    "addAttachmentData:typeIdentifier:filename:",
  ])
    host.method(className, false, selector, () => 0);
  host.method(className, false, "attachments", () => 0);
  host.method(className, false, "disableUserAttachments", () => undefined);
}
