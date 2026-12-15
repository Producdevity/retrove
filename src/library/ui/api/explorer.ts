import {
  percentage,
  type ApiReport,
  type FrameworkReport,
} from "../../../runtime/ios/coverage/report";
import { element, node } from "../../../ui/dom";
import { Filter, includesAny, isFilter, search } from "./filter";
import { frameworkView } from "./framework-view";
import { missingView } from "./missing-view";
import { formatCount, formatTally, itemRow, meterRow } from "./parts";

const MAX_RESULTS = 200;

export interface ExplorerContent {
  readonly title: string;
  readonly report: ApiReport;
  /** Completes "450 of 456 …". */
  readonly unit: string;
  readonly note: string;
  /** Set for a game: missing names that belong to no framework, shown apart and not counted. */
  readonly unidentified?: readonly string[];
}

/** Browses a report: frameworks, then one framework's classes and functions, or search results. */
export class ApiExplorer {
  private readonly dialog = element("api-explorer", HTMLDialogElement);
  private readonly title = element("api-title", HTMLHeadingElement);
  private readonly summary = element("api-summary", HTMLParagraphElement);
  private readonly back = element("api-back", HTMLButtonElement);
  private readonly body = element("api-body", HTMLDivElement);
  private readonly query = element("api-search", HTMLInputElement);
  private readonly filters = element("api-filter", HTMLFieldSetElement);
  private content: ExplorerContent | undefined;
  private framework: FrameworkReport | undefined;
  private scroll = 0;

  constructor() {
    this.back.addEventListener("click", () => {
      this.framework = undefined;
      this.render();
      this.body.scrollTop = this.scroll;
    });
    this.query.addEventListener("input", () => {
      this.framework = undefined;
      this.render();
    });
    this.filters.addEventListener("change", () => this.render());
    this.dialog.addEventListener("close", () => {
      this.content = this.framework = undefined;
      this.body.replaceChildren();
    });
  }
  open(content: ExplorerContent, framework?: FrameworkReport): void {
    this.content = content;
    this.framework = framework;
    this.scroll = 0;
    this.query.value = "";
    for (const option of this.filters.querySelectorAll("input"))
      option.checked = option.value === Filter.All;
    this.render();
    this.dialog.showModal();
  }
  private filter(): Filter {
    const value = this.filters.querySelector<HTMLInputElement>("input:checked")?.value ?? "";
    return isFilter(value) ? value : Filter.All;
  }
  private render(): void {
    const { content, framework } = this;
    if (!content) return;
    const tally = framework ?? content.report,
      text = this.query.value.trim();
    this.back.hidden = !framework;
    this.title.textContent = framework?.name ?? content.title;
    this.summary.replaceChildren(
      node("strong", "", `${percentage(tally)}%`),
      ` ${formatTally(tally)} ${content.unit}`,
    );
    if (framework) this.body.replaceChildren(...frameworkView(framework, this.filter()));
    else if (text) this.body.replaceChildren(...this.results(content.report, text));
    else this.body.replaceChildren(...this.overview(content));
    this.body.scrollTop = 0;
  }
  private show(framework: FrameworkReport): void {
    this.scroll = this.body.scrollTop;
    this.framework = framework;
    this.query.value = "";
    this.render();
  }
  private overview(content: ExplorerContent): HTMLElement[] {
    const { report, note, unidentified } = content,
      filter = this.filter();
    const groups = new Map<string, HTMLElement>();
    for (const framework of report.frameworks) {
      if (!includesAny(filter, framework)) continue;
      const box = groups.get(framework.group) ?? node("div", "group");
      groups.set(framework.group, box);
      box.append(meterRow(framework.name, framework, () => this.show(framework)));
    }
    const sections =
      unidentified && filter === Filter.Missing
        ? missingView(content.title, report, unidentified)
        : [...groups].flatMap(([name, box]) => [node("h3", "section-title", name), box]);
    if (!sections.length) sections.push(node("p", "api-empty", "Nothing here with this filter."));
    return [...sections, node("p", "group-footer", note)];
  }
  private results(report: ApiReport, text: string): HTMLElement[] {
    const matches = search(report, this.filter(), text);
    if (!matches.length) return [node("p", "api-empty", `No API matches “${text}”.`)];
    const box = node("div", "group"),
      list = node("ul", "api-items");
    list.append(
      ...matches
        .slice(0, MAX_RESULTS)
        .map(({ item, framework, section }) =>
          itemRow(item, section === item.name ? framework : `${framework} · ${section}`),
        ),
    );
    box.append(list);
    const count =
      matches.length > MAX_RESULTS
        ? `First ${MAX_RESULTS} of ${formatCount(matches.length)} matches`
        : `${matches.length} ${matches.length === 1 ? "match" : "matches"}`;
    return [node("h3", "section-title", count), box];
  }
}
