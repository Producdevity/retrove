import type { CrashIssue } from "./issue";
import type { CrashOffers } from "./offers";

export const ReportStatus = {
  Copied: "Full log copied. You can paste it into the GitHub report.",
  NotCopied:
    "The full log could not be copied. The GitHub report contains the main part of the log.",
} as const;
export interface ReportLinkOptions {
  readonly status: HTMLElement;
  readonly offers: Pick<CrashOffers, "handled">;
  readonly issue: () => CrashIssue | undefined;
  readonly opened?: () => void;
}

/**
 * A plain link, so no popup blocker gets in the way and it also works from the home screen.
 * Its address is filled in when it is pressed, and the same press copies the full log.
 */
export function connectReportLink(
  link: HTMLAnchorElement,
  { status, offers, issue, opened }: ReportLinkOptions,
): void {
  const fill = (): CrashIssue | undefined => {
    const current = issue();
    if (current) link.href = current.link;
    return current;
  };
  link.addEventListener("pointerdown", fill);
  link.addEventListener("click", () => {
    const current = fill();
    if (!current) return;
    offers.handled(current.key);
    status.textContent = "";
    void copy(current.log).then((copied) => {
      status.textContent = copied ? ReportStatus.Copied : ReportStatus.NotCopied;
    });
    opened?.();
  });
}
async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
