import {
  percentage,
  SectionKind,
  type ApiSection,
  type FrameworkReport,
} from "../../../runtime/ios/coverage/report";
import { node } from "../../../ui/dom";
import { includesAny, includesItem, type Filter } from "./filter";
import { chevron, formatTally, itemRow } from "./parts";

const MINIMUM_SHADE = 18;
const FULL = 100;
const LEGEND_STEPS = 5;
const MINIMUM_CELLS = 4;

/** Any implemented method is visible, however small its share. */
function shade(cell: HTMLElement, percent: number, some: boolean): void {
  const level = some ? MINIMUM_SHADE + (percent * (FULL - MINIMUM_SHADE)) / FULL : 0;
  cell.style.setProperty("--level", `${level.toFixed()}%`);
}

function sectionList(entry: ApiSection, filter: Filter): HTMLDetailsElement {
  const details = node("details", "api-section"),
    summary = node("summary", "row"),
    name = node("span", "api-section-name", entry.name);
  if (entry.kind === SectionKind.Additions) name.append(node("span", "api-note", "Added methods"));
  summary.append(name, node("span", "value", formatTally(entry)), chevron());
  details.append(summary);
  details.addEventListener("toggle", () => {
    if (!details.open || details.childElementCount > 1) return;
    const list = node("ul", "api-items");
    list.append(
      ...entry.items.filter((item) => includesItem(filter, item)).map((item) => itemRow(item)),
    );
    details.append(list);
  });
  return details;
}

function legend(): HTMLElement {
  const scale = node("span", "api-scale");
  scale.append("None");
  for (let index = 0; index < LEGEND_STEPS; index++) {
    const percent = (index * FULL) / (LEGEND_STEPS - 1),
      step = node("span", "api-cell");
    shade(step, percent, percent > 0);
    scale.append(step);
  }
  scale.append("All");
  return scale;
}

/** One cell per class, shaded by how much of it is implemented. The list below is the same data. */
function classMap(sections: readonly ApiSection[], open: (entry: ApiSection) => void): HTMLElement {
  const figure = node("div", "group api-map"),
    grid = node("div", "api-grid"),
    caption = node("p", "api-caption"),
    label = node("span"),
    entries = new Map<Element, ApiSection>();
  const hint = `${sections.length} classes`;
  label.textContent = hint;
  for (const entry of sections) {
    const cell = node("span", "api-cell");
    shade(cell, percentage(entry), entry.implemented > 0);
    entries.set(cell, entry);
    grid.append(cell);
  }
  const at = (event: Event): ApiSection | undefined =>
    event.target instanceof Element ? entries.get(event.target) : undefined;
  grid.addEventListener("pointerover", (event) => {
    const entry = at(event);
    label.textContent = entry ? `${entry.name} · ${formatTally(entry)}` : hint;
  });
  grid.addEventListener("pointerleave", () => {
    label.textContent = hint;
  });
  grid.addEventListener("click", (event) => {
    const entry = at(event);
    if (entry) open(entry);
  });
  caption.append(label, legend());
  figure.setAttribute("aria-hidden", "true");
  figure.append(grid, caption);
  return figure;
}

export function frameworkView(framework: FrameworkReport, filter: Filter): HTMLElement[] {
  const shown = framework.sections.filter((entry) => includesAny(filter, entry));
  const lists = new Map(shown.map((entry) => [entry, sectionList(entry, filter)]));
  const classes = [SectionKind.Class, SectionKind.Additions].flatMap((kind) =>
    shown.filter((entry) => entry.kind === kind),
  );
  const symbols = shown.filter((entry) => !classes.includes(entry));
  const group = (entries: readonly ApiSection[]): HTMLElement => {
    const box = node("div", "group");
    box.append(...entries.flatMap((entry) => lists.get(entry) ?? []));
    return box;
  };
  const open = (entry: ApiSection): void => {
    const details = lists.get(entry);
    if (!details) return;
    details.open = true;
    details.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  if (!shown.length) return [node("p", "api-empty", "Nothing here with this filter.")];
  return [
    ...(classes.length >= MINIMUM_CELLS ? [classMap(classes, open)] : []),
    ...(symbols.length ? [group(symbols)] : []),
    ...(classes.length ? [group(classes)] : []),
  ];
}
