import type { ApiReference } from "./api";
import { ClassHierarchy } from "./class-hierarchy";
import { ApiKind } from "./report";

const ALWAYS_LINKED = ["Objective-C runtime", "Foundation", "UIKit", "QuartzCore"];
const CXX = "C++ runtime";
const CORE_GROUP = "Core";
const C_LIBRARY = "C library";
const CXX_LIBRARY = /\/lib(?:std)?c\+\+/u;
const CXX_SYMBOL = /^__Z|^___(?:cxa|gxx|dynamic_cast)/u;
const FRAMEWORK = /\/([^/]+)\.framework\//u;
const SYSTEM_LIBRARIES: readonly (readonly [RegExp, string])[] = [
  [/\/libobjc\./u, "Objective-C runtime"],
  [/\/libsqlite3?\./u, "SQLite"],
  [/\/libz\./u, "zlib"],
];

export interface SelectorOwner {
  readonly framework: string;
  readonly className: string;
}
interface Symbol {
  readonly framework: string;
  readonly kind: ApiKind;
}

/** The framework an imported library path stands for. */
export function libraryName(library: string | null): string {
  if (!library) return C_LIBRARY;
  return (
    FRAMEWORK.exec(library)?.[1] ??
    SYSTEM_LIBRARIES.find(([pattern]) => pattern.test(library))?.[1] ??
    (CXX_LIBRARY.test(library) ? CXX : C_LIBRARY)
  );
}

/** Finds where an API name belongs in the iOS reference. */
export class ReferenceIndex {
  private readonly symbols = new Map<string, Symbol>();
  private readonly classes = new Map<string, string>();
  private readonly selectors = new Map<string, SelectorOwner[]>();
  private readonly groups = new Map<string, string>([[CXX, CORE_GROUP]]);

  readonly hierarchy: ClassHierarchy;

  constructor(reference: ApiReference) {
    this.hierarchy = new ClassHierarchy(reference);
    for (const { name: framework, group, functions, constants, classes } of reference.frameworks) {
      this.groups.set(framework, group);
      for (const name of functions) this.symbols.set(name, { framework, kind: ApiKind.Function });
      for (const name of constants) this.symbols.set(name, { framework, kind: ApiKind.Constant });
      for (const [className, entry] of classes) {
        if (entry.parent !== undefined) this.classes.set(className, framework);
        for (const selector of new Set([...entry.instance, ...entry.class]))
          this.addOwner(selector, { framework, className });
      }
    }
  }
  private addOwner(selector: string, owner: SelectorOwner): void {
    const owners = this.selectors.get(selector);
    if (owners) owners.push(owner);
    else this.selectors.set(selector, [owner]);
  }
  group(framework: string): string {
    return this.groups.get(framework) ?? CORE_GROUP;
  }
  classFramework(name: string, library: string | null): string {
    return this.classes.get(name) ?? libraryName(library);
  }
  symbol(name: string, library: string | null): Symbol {
    if (CXX_SYMBOL.test(`_${name}`)) return { framework: CXX, kind: ApiKind.Function };
    return this.symbols.get(name) ?? { framework: libraryName(library), kind: ApiKind.Function };
  }
  /** The classes a selector can belong to, among the frameworks the app links. */
  owners(selector: string, libraries: readonly string[]): SelectorOwner[] {
    const linked = new Set([...ALWAYS_LINKED, ...libraries.map(libraryName)]);
    return (this.selectors.get(selector) ?? []).filter((owner) => linked.has(owner.framework));
  }
}
