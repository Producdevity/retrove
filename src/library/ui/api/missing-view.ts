import { SectionKind, type ApiReport } from "../../../runtime/ios/coverage/report";
import { node } from "../../../ui/dom";
import { itemRow } from "./parts";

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
  unidentified: readonly string[],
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
  if (unidentified.length)
    lines.push("", "Not public iOS API", ...unidentified.map((name) => `- ${name}`));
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
export function missingView(
  app: string,
  report: ApiReport,
  unidentified: readonly string[],
): HTMLElement[] {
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
  if (!frameworks.length && !unidentified.length) return [];
  const others = unidentified.map((name) => {
    const row = node("li", "unidentified");
    row.append(node("code", "", name));
    return row;
  });
  return [
    copyButton(() => missingText(app, report, unidentified)),
    ...frameworks,
    ...(others.length
      ? [
          ...listed("Not public iOS API", others),
          node("p", "group-footer", "Private API or the game's own callbacks. Not counted."),
        ]
      : []),
  ];
}
