/** How long a successful copy stays confirmed. */
const CONFIRMATION_MS = 2500;

export function connectCopy(
  button: HTMLButtonElement,
  report: HTMLTextAreaElement,
  status: HTMLElement,
  refresh: () => void,
): void {
  let clearing = 0;
  button.addEventListener("click", () => {
    clearTimeout(clearing);
    status.textContent = "";
    refresh();
    const unavailable = (): void => {
      const disclosure = report.closest("details");
      if (disclosure) disclosure.open = true;
      report.focus();
      report.select();
      report.setSelectionRange(0, report.value.length);
      status.textContent =
        "The browser blocked copying. The text is selected, so you can copy it yourself.";
    };
    if (!navigator.clipboard) {
      unavailable();
      return;
    }
    void navigator.clipboard.writeText(report.value).then(() => {
      status.textContent = "Copied to clipboard.";
      clearing = window.setTimeout(() => {
        status.textContent = "";
      }, CONFIRMATION_MS);
    }, unavailable);
  });
}
