import { installInstanceValues } from "../objc/instance-values";
import { installMessageAttachments } from "./message-attachments";
import { endWhenShown, type ServiceHost } from "./host";

const PARENT = "UINavigationController";
const MAIL = "MFMailComposeViewController";
const MESSAGE = "MFMessageComposeViewController";
/** MFMailComposeResultCancelled and MessageComposeResultCancelled. */
const CANCELLED = 0;

/**
 * MessageUI on a device with no mail account and no messaging: apps check and hide the option.
 * A composer that is shown anyway reports that the player cancelled it.
 */
export function installMessageComposers(host: ServiceHost): void {
  for (const [name, check, delegate, selector, result, objects] of [
    [
      MAIL,
      "canSendMail",
      "mailComposeDelegate",
      "mailComposeController:didFinishWithResult:error:",
      [CANCELLED, 0],
      [],
    ],
    [
      MESSAGE,
      "canSendText",
      "messageComposeDelegate",
      "messageComposeViewController:didFinishWithResult:",
      [CANCELLED],
      ["body", "recipients", "subject"],
    ],
  ] as const) {
    host.hostClass(name, PARENT);
    host.method(name, true, check, () => 0);
    host.method(name, false, "init", (self) => self);
    const values = installInstanceValues(
      host,
      name,
      { objects, words: { [delegate]: 0 } },
      (self) => host.deallocAs(PARENT, self),
    );
    endWhenShown(
      host,
      name,
      (self) => values.get(self, delegate),
      selector,
      () => [...result],
    );
  }
  for (const selector of [
    "setSubject:",
    "setToRecipients:",
    "setCcRecipients:",
    "setBccRecipients:",
    "setMessageBody:isHTML:",
    "addAttachmentData:mimeType:fileName:",
  ])
    host.method(MAIL, false, selector, () => undefined);
  host.method(MESSAGE, true, "canSendAttachments", () => 0);
  host.method(MESSAGE, true, "canSendSubject", () => 0);
  installMessageAttachments(host, MESSAGE);
}
