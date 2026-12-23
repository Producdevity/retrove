import { NOT_FOUND } from "../../foundation/index-paths";
import type { CollectionHost } from "./host";
import { CollectionClass } from "./names";
import type { Path } from "./state";
import type { Update } from "./updates";

/** UICollectionUpdateAction. */
export const UpdateAction = { Insert: 0, Delete: 1, Reload: 2, Move: 3 } as const;
export interface UpdateItem {
  readonly action: number;
  readonly before?: Path;
  readonly after?: Path;
}
/** An update of a whole section names no item. */
const section = (index: number): Path => [index, NOT_FOUND];

/** One item for each element an update changes, as a layout is told of them. */
export function updateItems(update: Update): UpdateItem[] {
  switch (update.kind) {
    case "insertItems":
      return update.paths.map((after) => ({ action: UpdateAction.Insert, after }));
    case "deleteItems":
      return update.paths.map((before) => ({ action: UpdateAction.Delete, before }));
    case "insertSections":
      return update.sections.map((at) => ({ action: UpdateAction.Insert, after: section(at) }));
    case "deleteSections":
      return update.sections.map((at) => ({ action: UpdateAction.Delete, before: section(at) }));
    case "moveItem":
      return [{ action: UpdateAction.Move, before: update.from, after: update.to }];
    case "moveSection":
      return [
        { action: UpdateAction.Move, before: section(update.from), after: section(update.to) },
      ];
  }
}
export const reloadedItems = (paths: readonly Path[]): UpdateItem[] =>
  paths.map((path) => ({ action: UpdateAction.Reload, before: path, after: path }));
export const reloadedSections = (sections: readonly number[]): UpdateItem[] =>
  reloadedItems(sections.map(section));

/** UICollectionViewUpdateItem, which prepareForCollectionViewUpdates: receives. */
export class UpdateItems {
  readonly #items = new Map<number, UpdateItem & { readonly paths: readonly number[] }>();
  constructor(
    private readonly host: CollectionHost,
    /** A retained NSIndexPath. */
    private readonly indexPath: (path: Path) => number,
  ) {}
  create(item: UpdateItem): number {
    const { host } = this,
      pointer = host.alloc(host.classNamed(CollectionClass.UpdateItem));
    const paths = [item.before, item.after].map((path) => (path ? this.indexPath(path) : 0));
    this.#items.set(pointer, { ...item, paths });
    return host.autorelease(pointer);
  }
  install(): void {
    const { host } = this,
      name = CollectionClass.UpdateItem;
    host.hostClass(name, "NSObject");
    for (const [index, getter] of ["indexPathBeforeUpdate", "indexPathAfterUpdate"].entries())
      host.method(name, false, getter, (self) => this.#items.get(self)?.paths[index] ?? 0);
    host.method(name, false, "updateAction", (self) => this.#items.get(self)?.action ?? 0);
    host.method(name, false, "dealloc", async (self) => {
      const { paths = [] } = this.#items.get(self) ?? {};
      this.#items.delete(self);
      for (const path of paths) if (path) await host.release(path);
      host.destroy(self);
    });
  }
}
