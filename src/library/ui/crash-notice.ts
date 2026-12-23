import { closedSession } from "../../diagnostics/crash/closed-session";
import { browserStorage, type CrashOffers } from "../../diagnostics/crash/offers";
import { CrashPrompt, PromptText } from "../../diagnostics/crash/prompt";
import { element } from "../../ui/dom";

const TEXT = `The browser closed the app, probably because it used too much memory. ${PromptText.Offer}`;

/** Offers a report, once, for a game whose page the browser closed before it could show anything. */
export async function connectCrashNotice(offers: CrashOffers): Promise<void> {
  const storage = browserStorage();
  if (!storage || !navigator.locks || !offers.enabled) return;
  const issue = await closedSession(storage, navigator.locks);
  if (!issue || !new CrashPrompt(offers).offer(issue, TEXT)) return;
  element("crash-offer-title", HTMLHeadingElement).textContent = `${issue.app} crashed`;
  offers.handled(issue.key);
}
