import type { ApiItem, ApiReport, Tally } from "../../../runtime/ios/coverage/report";

export const Filter = { All: "all", Implemented: "implemented", Missing: "missing" } as const;
export type Filter = (typeof Filter)[keyof typeof Filter];

export function isFilter(value: string): value is Filter {
  return Object.values(Filter).some((filter) => filter === value);
}
export function includesItem(filter: Filter, item: ApiItem): boolean {
  return filter === Filter.All || item.implemented === (filter === Filter.Implemented);
}
/** Whether a framework, class or list has anything left to show. */
export function includesAny(filter: Filter, { implemented, total }: Tally): boolean {
  if (filter === Filter.Implemented) return implemented > 0;
  return filter === Filter.Missing ? implemented < total : total > 0;
}

export interface SearchMatch {
  readonly item: ApiItem;
  readonly framework: string;
  readonly section: string;
}
export function search(report: ApiReport, filter: Filter, text: string): SearchMatch[] {
  const wanted = text.toLowerCase();
  return report.frameworks.flatMap(({ name: framework, sections }) =>
    sections.flatMap(({ name: section, items }) =>
      items
        .filter((item) => includesItem(filter, item) && item.name.toLowerCase().includes(wanted))
        .map((item) => ({ item, framework, section })),
    ),
  );
}
