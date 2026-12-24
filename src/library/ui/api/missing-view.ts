import type { Compatibility } from "../../../runtime/ios/coverage/compatibility";
import { SectionKind, type ApiReport } from "../../../runtime/ios/coverage/report";
import { node } from "../../../ui/dom";
import { itemRow } from "./parts";

export type UncountedMethods = Pick<Compatibility, "unidentified" | "uncertain">;
const UNCERTAIN = "Possibly missing";
const UNCERTAIN_NOTE =
  "The app calls methods with these names. The listed classes do not have them in Retrove, but the app may only call them on other classes. These methods are not included in the count.";
const COPY = "Copy missing APIs";

function missingItems(report: ApiReport) {
  return report.frameworks
    .map(({ name, sections }) => ({
      name,
      items: sections.flatMap(({ kind, name: owner, items }) =>
        items
          .filter((item) => !item.implemented)
          .map((item) => ({
            item,
            owner: kind === SectionKind.Class && owner !== item.name ? owner : undefined,
          })),
      ),
    }))
    .filter(({ items }) => items.length > 0);
}

/** The missing APIs as text, for a bug report. */
export function missingText(
  app: string,
  report: ApiReport,
  { unidentified, uncertain }: UncountedMethods,
): string {
  const lines = [`${app}: ${report.implemented} of ${report.total} iOS APIs implemented`];
  for (const { name, items } of missingItems(report))
    lines.push(
      "",
      name,
      ...items.map(
        ({ item, owner }) =>
          `- ${owner ? `${owner} ` : ""}${item.name}${item.optional ? " (optional)" : ""}`,
      ),
    );
  if (uncertain.length)
    lines.push(
      "",
      UNCERTAIN,
      ...uncertain.map(({ name, classes }) => `- ${name} (${classes.join(", ")})`),
    );
  if (unidentified.length)
    lines.push("", "Not in the public iOS API", ...unidentified.map((name) => `- ${name}`));
  return `${lines.join("\n")}\n`;
}

function copyButton(text: () => string): HTMLElement {
  const box = node("div", "group"),
    button = node("button", "row action"),
    label = node("span", "", COPY);
  button.append(label);
  button.addEventListener("click", () => {
    navigator.clipboard.writeText(text()).then(
      () => (label.textContent = "Copied"),
      () => (label.textContent = "The browser blocked copying"),
    );
  });
  box.append(button);
  return box;
}

/** Everything a game uses that is missing, in one list. */
export function missingView(app: string, report: ApiReport, game: UncountedMethods): HTMLElement[] {
  const { unidentified, uncertain } = game;
  const listed = (title: string, rows: readonly HTMLElement[]): HTMLElement[] => {
    const box = node("div", "group"),
      list = node("ul", "api-items");
    list.append(...rows);
    box.append(list);
    return [node("h3", "section-title", title), box];
  };
  const frameworks = missingItems(report).flatMap(({ name, items }) =>
    listed(
      name,
      items.map(({ item, owner }) => itemRow(item, owner)),
    ),
  );
  if (!frameworks.length && !unidentified.length && !uncertain.length) return [];
  const uncounted = (name: string, classes?: string): HTMLElement => {
    const row = node("li", "uncounted");
    row.append(node("code", "", name));
    if (classes) row.append(node("span", "api-note", classes));
    return row;
  };
  const others = unidentified.map((name) => uncounted(name)),
    possible = uncertain.map(({ name, classes }) => uncounted(name, classes.join(", ")));
  return [
    copyButton(() => missingText(app, report, game)),
    ...frameworks,
    ...(possible.length
      ? [...listed(UNCERTAIN, possible), node("p", "group-footer", UNCERTAIN_NOTE)]
      : []),
    ...(others.length
      ? [
          ...listed("Not in the public iOS API", others),
          node(
            "p",
            "group-footer",
            "Private iOS APIs or callbacks defined by the app. They are not included in the count.",
          ),
        ]
      : []),
  ];
}
