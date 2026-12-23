import { element } from "../../ui/dom";
import type { CrashIssue } from "./issue";
import type { CrashOffers } from "./offers";
import { connectReportLink } from "./report-link";

export const PromptText = {
  Offer:
    "You can report this crash on GitHub. The details are filled in for you. Reports are public, so check the report before you post it.",
  Off: "Crash report requests are off. You can turn them on in Settings.",
} as const;
/** A tap meant for the game must not land on a button that just appeared under the finger. */
const SETTLE_MS = 600;

/** The offer to report a crash, on the player's failure screen and in the library. */
export class CrashPrompt {
  private readonly root = element("crash-offer", HTMLElement);
  private readonly text = element("crash-offer-text", HTMLParagraphElement);
  private readonly choices = [
    element("crash-dismiss", HTMLButtonElement),
    element("crash-never", HTMLButtonElement),
  ];
  private issue: CrashIssue | undefined;
  constructor(private readonly offers: CrashOffers) {
    const link = element("crash-report", HTMLAnchorElement),
      [dismiss, never] = this.choices,
      status = element("crash-status", HTMLParagraphElement);
    connectReportLink(link, {
      status,
      offers,
      issue: () => this.issue,
      opened: () => {
        for (const choice of this.choices) choice.hidden = true;
      },
    });
    dismiss?.addEventListener("click", () => {
      this.settle();
      this.root.hidden = true;
    });
    never?.addEventListener("click", () => {
      this.settle();
      offers.enable(false);
      for (const choice of [link, ...this.choices]) choice.hidden = true;
      this.text.hidden = true;
      status.textContent = PromptText.Off;
    });
  }
  /** Shows the offer unless it is turned off or this crash was dealt with; returns whether it did. */
  offer(issue: CrashIssue | undefined, text: string = PromptText.Offer): boolean {
    if (!issue || !this.offers.wants(issue.key)) return false;
    this.issue = issue;
    this.text.textContent = text;
    this.root.hidden = false;
    this.root.inert = true;
    setTimeout(() => {
      this.root.inert = false;
    }, SETTLE_MS);
    return true;
  }
  private settle(): void {
    if (this.issue) this.offers.handled(this.issue.key);
  }
}
