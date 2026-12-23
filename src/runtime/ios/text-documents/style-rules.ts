import type { Attributes } from "./html-tokens";

export interface Declaration {
  readonly name: string;
  readonly value: string;
  readonly important: boolean;
}
/** What a selector looks at. */
export interface StyledElement {
  readonly tag: string;
  readonly attributes: Attributes;
}
interface SimpleSelector {
  readonly tag: string;
  readonly id: string;
  readonly classes: readonly string[];
}
interface Rule {
  /** From the outermost ancestor to the element itself. */
  readonly selector: readonly SimpleSelector[];
  readonly weight: number;
  readonly declarations: readonly Declaration[];
}
const Weight = { Id: 10_000, Class: 100, Tag: 1 } as const;
const SIMPLE = /^([a-z][a-z0-9]*|\*)?((?:[.#][\w-]+)*)(?::link)?$/iu;
const AT_RULES = /@[^{;]*(?:;|\{(?:[^{}]|\{[^{}]*\})*\})/gu;
const COMMENTS = /\/\*[^]*?\*\//gu;

export function parseDeclarations(source: string): Declaration[] {
  return source
    .replace(COMMENTS, "")
    .split(/;(?![^(]*\))/u)
    .flatMap((each) => {
      const colon = each.indexOf(":");
      if (colon < 0) return [];
      const raw = each.slice(colon + 1).trim(),
        value = raw.replace(/\s*!important$/iu, "");
      return [{ name: each.slice(0, colon).trim().toLowerCase(), value, important: value !== raw }];
    });
}
function parseSelector(source: string): SimpleSelector[] | undefined {
  const parts: SimpleSelector[] = [];
  for (const part of source.trim().split(/\s*>\s*|\s+/u)) {
    const [whole, tag = "", names = ""] = SIMPLE.exec(part) ?? [];
    if (!whole) return undefined;
    const marks = names.match(/[.#][\w-]+/gu) ?? [];
    parts.push({
      tag: tag === "*" ? "" : tag.toLowerCase(),
      id: marks.find((mark) => mark.startsWith("#"))?.slice(1) ?? "",
      classes: marks.filter((mark) => mark.startsWith(".")).map((mark) => mark.slice(1)),
    });
  }
  return parts;
}
const weigh = ({ tag, id, classes }: SimpleSelector): number =>
  (id ? Weight.Id : 0) + classes.length * Weight.Class + (tag ? Weight.Tag : 0);

const matches = (selector: SimpleSelector, { tag, attributes }: StyledElement): boolean => {
  const own = (attributes.get("class") ?? "").split(/\s+/u);
  return (
    (!selector.tag || selector.tag === tag) &&
    (!selector.id || selector.id === attributes.get("id")) &&
    selector.classes.every((name) => own.includes(name))
  );
};

/** The rules of a document's style elements: tags, classes and ids, alone or inside each other. */
export class StyleRules {
  readonly #rules: Rule[] = [];

  add(source: string): void {
    const plain = source
      .replace(COMMENTS, "")
      .replace(/<!--|-->/gu, "")
      .replace(AT_RULES, "");
    for (const [, selectors = "", body = ""] of plain.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
      const declarations = parseDeclarations(body);
      for (const each of selectors.split(",")) {
        const selector = parseSelector(each);
        if (!selector) continue;
        const weight = selector.reduce((sum, part) => sum + weigh(part), 0);
        this.#rules.push({ selector, weight, declarations });
      }
    }
  }
  /** What applies to the last element of a path from the root, the strongest at the end. */
  declarations(path: readonly StyledElement[], inline: string | undefined): Declaration[] {
    const applied = this.#rules
      .filter(({ selector }) => this.#fits(selector, path))
      .toSorted((first, second) => first.weight - second.weight)
      .flatMap((rule) => rule.declarations)
      .concat(inline ? parseDeclarations(inline) : []);
    return applied.toSorted((first, second) => Number(first.important) - Number(second.important));
  }
  #fits(selector: readonly SimpleSelector[], path: readonly StyledElement[]): boolean {
    const element = path.at(-1),
      own = selector.at(-1);
    if (!element || !own || !matches(own, element)) return false;
    let depth = path.length - 1;
    for (const outer of selector.slice(0, -1).toReversed()) {
      do depth--;
      while (depth >= 0 && !matches(outer, path[depth] ?? element));
      if (depth < 0) return false;
    }
    return true;
  }
}
