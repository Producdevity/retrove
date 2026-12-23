import type { Place, Results } from "./sections";

/** NSFetchedResultsChangeType. */
export const ChangeType = { Insert: 1, Delete: 2, Move: 3, Update: 4 } as const;
export interface ObjectChange {
  readonly object: number;
  readonly type: number;
  readonly from: Place | undefined;
  readonly to: Place | undefined;
}
export interface SectionChange {
  readonly type: number;
  readonly index: number;
}
/** The sections that went, by their old positions, and those that came, by their new ones. */
export function sectionChanges(before: Results, after: Results): SectionChange[] {
  const missing = (from: Results, other: Results, type: number): SectionChange[] =>
    from.sections.flatMap(({ name }, index) =>
      other.sectionNamed(name) === undefined ? [{ type, index }] : [],
    );
  return [
    ...missing(before, after, ChangeType.Delete),
    ...missing(after, before, ChangeType.Insert),
  ];
}
/** The changed objects that no longer stand in the same order among the others. */
function moved(before: Results, after: Results, changed: ReadonlySet<number>): Set<number> {
  const old = new Map(before.objects.map((object, index) => [object, index]));
  const found = new Set<number>(),
    kept = after.objects.filter((object) => old.has(object));
  let last = -1;
  for (const [index, object] of kept.entries()) {
    const position = old.get(object) ?? 0;
    if (changed.has(object)) {
      const next = kept.slice(index + 1).find((other) => !changed.has(other)),
        limit = next === undefined ? Infinity : (old.get(next) ?? 0);
      if (position < last || position > limit) {
        found.add(object);
        continue;
      }
    }
    last = position;
  }
  return found;
}
/** What a table showing the results has to do to follow a change. */
export function objectChanges(
  before: Results,
  after: Results,
  changed: ReadonlySet<number>,
): ObjectChange[] {
  const elsewhere = moved(before, after, changed),
    changes: ObjectChange[] = [];
  for (const object of before.objects)
    if (!after.place(object))
      changes.push({ object, type: ChangeType.Delete, from: before.place(object), to: undefined });
  for (const object of after.objects) {
    const from = before.place(object),
      to = after.place(object);
    if (!from) changes.push({ object, type: ChangeType.Insert, from, to });
    else if (to) {
      const same = before.sections[from.section]?.name === after.sections[to.section]?.name;
      if (elsewhere.has(object) || !same) changes.push({ object, type: ChangeType.Move, from, to });
      else if (changed.has(object))
        changes.push({ object, type: ChangeType.Update, from, to: undefined });
    }
  }
  return changes;
}
