import { samePath, type Path } from "./state";

export type Update =
  | { kind: "insertItems"; paths: readonly Path[] }
  | { kind: "deleteItems"; paths: readonly Path[] }
  | { kind: "insertSections"; sections: readonly number[] }
  | { kind: "deleteSections"; sections: readonly number[] }
  | { kind: "moveItem"; from: Path; to: Path }
  | { kind: "moveSection"; from: number; to: number };

const ascending = (left: number, right: number) => left - right;

/** Where an index lands once the given final indexes are inserted. */
function afterInsert(index: number, inserted: readonly number[]): number {
  let result = index;
  for (const position of [...inserted].sort(ascending)) if (position <= result) result++;
  return result;
}
function afterDelete(index: number, deleted: readonly number[]): number {
  return index - deleted.filter((position) => position < index).length;
}
function items(selected: readonly Path[], update: Update): Path[] {
  switch (update.kind) {
    case "insertItems":
      return selected.map(([section, item]) => [
        section,
        afterInsert(
          item,
          update.paths.filter((path) => path[0] === section).map((path) => path[1]),
        ),
      ]);
    case "deleteItems":
      return selected
        .filter((path) => !update.paths.some((deleted) => samePath(deleted, path)))
        .map(([section, item]) => [
          section,
          afterDelete(
            item,
            update.paths.filter((path) => path[0] === section).map((path) => path[1]),
          ),
        ]);
    default:
      return [...selected];
  }
}
function sections(selected: readonly Path[], update: Update): Path[] {
  switch (update.kind) {
    case "insertSections":
      return selected.map(([section, item]) => [afterInsert(section, update.sections), item]);
    case "deleteSections":
      return selected
        .filter(([section]) => !update.sections.includes(section))
        .map(([section, item]) => [afterDelete(section, update.sections), item]);
    default:
      return [...selected];
  }
}

/** The selected items after a data model update, as UICollectionView keeps them. */
export function shiftSelection(selected: readonly Path[], update: Update): Path[] {
  if (update.kind === "moveItem") {
    const moved = selected.some((path) => samePath(path, update.from)),
      others = selected.filter((path) => !samePath(path, update.from)),
      shifted = items(items(others, { kind: "deleteItems", paths: [update.from] }), {
        kind: "insertItems",
        paths: [update.to],
      });
    return moved ? [...shifted, update.to] : shifted;
  }
  if (update.kind === "moveSection") {
    const inside = selected.filter(([section]) => section === update.from),
      others = selected.filter(([section]) => section !== update.from),
      shifted = sections(sections(others, { kind: "deleteSections", sections: [update.from] }), {
        kind: "insertSections",
        sections: [update.to],
      });
    return [...shifted, ...inside.map(([, item]): Path => [update.to, item])];
  }
  return sections(items(selected, update), update);
}
