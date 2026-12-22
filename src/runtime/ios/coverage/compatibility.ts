import { provides, responds, type ApiReference, type ApiSurface } from "./api";
import type { UncertainMethod } from "./class-hierarchy";
import { ReferenceIndex, type SelectorOwner } from "./reference-index";
import {
  ApiKind,
  apiReport,
  frameworkReport,
  section,
  SectionKind,
  type ApiItem,
  type ApiReport,
} from "./report";
import type { ApiUsage } from "./usage";

/** How much of the iOS API an app refers to Retrove provides. */
export interface Compatibility extends ApiReport {
  /** Missing selectors outside the public API: calls between the app's own parts, or private API. */
  readonly unidentified: readonly string[];
  /** Counted as implemented because another class has them; these classes do not. */
  readonly uncertain: readonly UncertainMethod[];
}
interface FrameworkItems {
  readonly classes: Map<string, ApiItem[]>;
  readonly functions: ApiItem[];
  readonly constants: ApiItem[];
}

class UsedFrameworks {
  private readonly frameworks = new Map<string, FrameworkItems>();
  constructor(private readonly index: ReferenceIndex) {}
  items(name: string): FrameworkItems {
    const existing = this.frameworks.get(name);
    if (existing) return existing;
    const created = { classes: new Map<string, ApiItem[]>(), functions: [], constants: [] };
    this.frameworks.set(name, created);
    return created;
  }
  addToClass(framework: string, className: string, item: ApiItem): void {
    const { classes } = this.items(framework),
      items = classes.get(className);
    if (items) items.push(item);
    else classes.set(className, [item]);
  }
  report(): ApiReport {
    const frameworks = [...this.frameworks].map(([name, { classes, functions, constants }]) =>
      frameworkReport(name, this.index.group(name), [
        ...[...classes].map(([className, items]) => section(SectionKind.Class, className, items)),
        section(SectionKind.Functions, "Functions", functions),
        section(SectionKind.Constants, "Constants", constants),
      ]),
    );
    return apiReport(frameworks.sort((left, right) => right.total - left.total));
  }
}

/** A selector does not name its class, so the owner is the likeliest one the app could mean. */
function likelyOwner(
  owners: readonly SelectorOwner[],
  imported: ReadonlyMap<string, boolean>,
  provides: (owner: SelectorOwner) => boolean,
): SelectorOwner | undefined {
  const used = owners.filter((owner) => imported.has(owner.className));
  return used.find(provides) ?? owners.find(provides) ?? used[0] ?? owners[0];
}

export function compatibility(
  reference: ApiReference,
  surface: ApiSurface,
  usage: ApiUsage,
): Compatibility {
  const index = new ReferenceIndex(reference),
    used = new UsedFrameworks(index),
    imported = new Map(usage.classes.map(({ name, optional }) => [name, optional]));
  for (const { name, library, optional } of usage.classes)
    used.addToClass(index.classFramework(name, library), name, {
      kind: ApiKind.Class,
      name,
      implemented: surface.classes.has(name),
      optional,
    });
  for (const { name, library, optional } of usage.symbols) {
    const plain = name.replace(/^_/u, ""),
      { framework, kind } = index.symbol(plain, library),
      items = used.items(framework);
    (kind === ApiKind.Constant ? items.constants : items.functions).push({
      kind,
      name: plain,
      implemented: provides(surface, { name, library }),
      optional,
    });
  }
  const provided = new Set(
    [...surface.classes.values()].flatMap((entry) => [...entry.instance, ...entry.class]),
  );
  const unidentified: string[] = [],
    uncertain: UncertainMethod[] = [];
  for (const selector of usage.selectors) {
    const owner = likelyOwner(
      index.owners(selector, usage.libraries),
      imported,
      ({ className }) =>
        responds(surface, className, selector, false) ||
        responds(surface, className, selector, true),
    );
    if (provided.has(selector)) {
      const method = index.hierarchy.uncertain(selector, imported.keys(), surface);
      if (method) uncertain.push(method);
    }
    if (owner)
      used.addToClass(owner.framework, owner.className, {
        kind: ApiKind.Method,
        name: selector,
        implemented: provided.has(selector),
        optional: imported.get(owner.className) ?? false,
      });
    else if (!provided.has(selector)) unidentified.push(selector);
  }
  return { ...used.report(), unidentified, uncertain };
}
