import { responds, type ApiReference, type ApiSurface } from "./api";

interface Declarations {
  parent: string | null;
  readonly instance: Set<string>;
  readonly class: Set<string>;
}
/** Declared for every object or coder, but only answered by the subclasses that support them. */
const OPTIONAL_DECLARATIONS =
  /^(?:(?:mutableC|c)opy(?:WithZone:)?|(?:en|de)code\w.*|systemVersion)$/u;

/** A method a game may call on a class whose Retrove version does not have it. */
export interface UncertainMethod {
  readonly name: string;
  readonly classes: readonly string[];
}

/** The methods each iOS class declares, with the categories other frameworks add. */
export class ClassHierarchy {
  private readonly classes = new Map<string, Declarations>();

  constructor(reference: ApiReference) {
    for (const { classes } of reference.frameworks)
      for (const [name, entry] of classes) {
        const known = this.classes.get(name) ?? {
          parent: null,
          instance: new Set<string>(),
          class: new Set<string>(),
        };
        this.classes.set(name, known);
        for (const selector of entry.instance) known.instance.add(selector);
        for (const selector of entry.class) known.class.add(selector);
        known.parent = entry.parent ?? known.parent;
      }
  }
  private declaring(name: string, selector: string, onClass: boolean): string | undefined {
    for (let current: string | null = name; current;) {
      const entry = this.classes.get(current);
      if (!entry) return undefined;
      if ((onClass ? entry.class : entry.instance).has(selector)) return current;
      current = entry.parent;
    }
    return undefined;
  }
  /**
   * The imported classes that have this method on iOS but not in Retrove. Machine code does not
   * say which class a selector is sent to, so each is a possibility, not a known gap.
   */
  uncertain(
    selector: string,
    imported: Iterable<string>,
    surface: ApiSurface,
  ): UncertainMethod | undefined {
    if (OPTIONAL_DECLARATIONS.test(selector)) return undefined;
    const classes = new Set<string>();
    for (const name of imported) {
      if (!surface.classes.has(name)) continue;
      const forms = [false, true].flatMap((onClass) => {
        const owner = this.declaring(name, selector, onClass);
        return owner === undefined ? [] : [{ owner, onClass }];
      });
      // Either form could be the one the game calls; one that works explains the selector.
      if (!forms.length || forms.some(({ onClass }) => responds(surface, name, selector, onClass)))
        continue;
      for (const { owner, onClass } of forms)
        classes.add(responds(surface, owner, selector, onClass) ? name : owner);
    }
    return classes.size ? { name: selector, classes: [...classes].sort() } : undefined;
  }
}
