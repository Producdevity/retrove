import type { CdHost } from "../host";

/** NSNotFound for an object that is nowhere. */
export interface Place {
  readonly section: number;
  readonly row: number;
}
export interface Section {
  readonly name: string | undefined;
  readonly objects: readonly number[];
}
/** The results of a controller in their sections. */
export class Results {
  readonly #places = new Map<number, Place>();
  readonly #names = new Map<string | undefined, number>();
  constructor(
    readonly objects: readonly number[],
    readonly sections: readonly Section[],
  ) {
    for (const [section, { objects: members, name }] of sections.entries()) {
      this.#names.set(name, section);
      for (const [row, object] of members.entries()) this.#places.set(object, { section, row });
    }
  }
  place(object: number): Place | undefined {
    return this.#places.get(object);
  }
  sectionNamed(name: string | undefined): number | undefined {
    return this.#names.get(name);
  }
}
/** The name of the section an object belongs to. */
async function sectionName(host: CdHost, object: number, keyPath: string): Promise<string> {
  const value = await host.object(object, "valueForKeyPath:", [host.string(keyPath)]);
  if (!value) return "";
  if (host.isKind(value, "NSString")) return host.text(value);
  const text = await host.object(value, "description");
  return text ? host.text(text) : "";
}
export interface Grouped {
  readonly results: Results;
  /** The first object whose section was already over, if any. */
  readonly misplaced: { readonly index: number; readonly name: string } | undefined;
}
/** Splits sorted objects where the section name changes. */
export async function grouped(
  host: CdHost,
  objects: readonly number[],
  keyPath: string | undefined,
): Promise<Grouped> {
  if (keyPath === undefined)
    return {
      results: new Results(objects, [{ name: undefined, objects }]),
      misplaced: undefined,
    };
  const sections: { name: string; objects: number[] }[] = [],
    seen = new Set<string>();
  let misplaced: Grouped["misplaced"];
  for (const [index, object] of objects.entries()) {
    const name = await sectionName(host, object, keyPath),
      last = sections.at(-1);
    if (last?.name === name) {
      last.objects.push(object);
      continue;
    }
    if (seen.has(name)) {
      misplaced ??= { index, name };
      sections.find((section) => section.name === name)?.objects.push(object);
      continue;
    }
    seen.add(name);
    sections.push({ name, objects: [object] });
  }
  const ordered = misplaced ? sections.flatMap((section) => section.objects) : objects;
  return { results: new Results(ordered, sections), misplaced };
}
