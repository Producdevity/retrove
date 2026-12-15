import { responds, type ApiClass, type ApiReference, type ApiSurface } from "./api";
import {
  ApiKind,
  apiReport,
  frameworkReport,
  section,
  SectionKind,
  type ApiItem,
  type ApiReport,
  type ApiSection,
} from "./report";

function classSection(surface: ApiSurface, name: string, entry: ApiClass): ApiSection {
  const additions = entry.parent === undefined;
  const methods = (selectors: readonly string[], onClass: boolean): ApiItem[] =>
    selectors.map((selector) => ({
      kind: ApiKind.Method,
      name: `${onClass ? "+" : "-"}${selector}`,
      implemented: responds(surface, name, selector, onClass),
    }));
  const own: ApiItem[] = additions
    ? []
    : [{ kind: ApiKind.Class, name, implemented: surface.classes.has(name) }];
  return section(additions ? SectionKind.Additions : SectionKind.Class, name, [
    ...own,
    ...methods(entry.class, true),
    ...methods(entry.instance, false),
  ]);
}

/** Compares the public iOS API with what Retrove provides. Present does not mean complete. */
export function apiCoverage(reference: ApiReference, surface: ApiSurface): ApiReport {
  const symbols = (kind: ApiKind, names: readonly string[]): ApiItem[] =>
    names.map((name) => ({ kind, name, implemented: surface.symbols.has(`_${name}`) }));
  return apiReport(
    reference.frameworks.map((framework) =>
      frameworkReport(framework.name, framework.group, [
        ...[...framework.classes].map(([name, entry]) => classSection(surface, name, entry)),
        section(SectionKind.Functions, "Functions", symbols(ApiKind.Function, framework.functions)),
        section(SectionKind.Constants, "Constants", symbols(ApiKind.Constant, framework.constants)),
      ]),
    ),
  );
}
