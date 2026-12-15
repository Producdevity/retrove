export const ApiKind = {
  Class: "class",
  Method: "method",
  Function: "function",
  Constant: "constant",
} as const;
export type ApiKind = (typeof ApiKind)[keyof typeof ApiKind];
export const SectionKind = {
  Class: "class",
  /** Methods a framework adds to another framework's class. */
  Additions: "additions",
  Functions: "functions",
  Constants: "constants",
} as const;
export type SectionKind = (typeof SectionKind)[keyof typeof SectionKind];

export interface Tally {
  readonly implemented: number;
  readonly total: number;
}
export interface ApiItem {
  readonly kind: ApiKind;
  readonly name: string;
  readonly implemented: boolean;
  /** The app checks for it at run time, so it can be absent. */
  readonly optional?: boolean;
}
export interface ApiSection extends Tally {
  readonly kind: SectionKind;
  readonly name: string;
  readonly items: readonly ApiItem[];
}
export interface FrameworkReport extends Tally {
  readonly name: string;
  readonly group: string;
  readonly sections: readonly ApiSection[];
}
/** Implemented and missing API by framework: all of iOS, or the part one app uses. */
export interface ApiReport extends Tally {
  readonly frameworks: readonly FrameworkReport[];
}

const PERCENT = 100;
/** Rounded down, so only complete coverage reads as 100. */
export function percentage({ implemented, total }: Tally): number {
  return total ? Math.floor((implemented / total) * PERCENT) : PERCENT;
}
function sum(tallies: readonly Tally[]): Tally {
  return {
    implemented: tallies.reduce((count, each) => count + each.implemented, 0),
    total: tallies.reduce((count, each) => count + each.total, 0),
  };
}
export function section(kind: SectionKind, name: string, items: readonly ApiItem[]): ApiSection {
  const implemented = items.filter((item) => item.implemented).length;
  return { kind, name, items, implemented, total: items.length };
}
export function frameworkReport(
  name: string,
  group: string,
  sections: readonly ApiSection[],
): FrameworkReport {
  const filled = sections.filter((each) => each.total > 0);
  return { name, group, sections: filled, ...sum(filled) };
}
export function apiReport(frameworks: readonly FrameworkReport[]): ApiReport {
  return { frameworks, ...sum(frameworks) };
}
