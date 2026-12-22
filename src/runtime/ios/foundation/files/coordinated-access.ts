/** NSFileCoordinatorReadingOptions and NSFileCoordinatorWritingOptions. */
export const Reading = { WithoutChanges: 1 } as const;
export const Writing = { ForDeleting: 1, ForMoving: 2, ForMerging: 4, ForReplacing: 8 } as const;
const REMOVES = Writing.ForDeleting | Writing.ForReplacing;
const AFFECTS_CONTENTS = REMOVES | Writing.ForMoving;

export interface AccessItem {
  path: string;
  /** The URL the app passed, or a new one after the item moved. */
  url: number;
  readonly write: boolean;
  readonly options: number;
}
/** Messages a coordinator sends a presenter before the access, in this order. */
export const PresenterAsk = {
  RelinquishToReader: "relinquishPresentedItemToReader:",
  RelinquishToWriter: "relinquishPresentedItemToWriter:",
  Delete: "accommodatePresentedItemDeletionWithCompletionHandler:",
  Save: "savePresentedItemChangesWithCompletionHandler:",
} as const;
export type PresenterAsk = (typeof PresenterAsk)[keyof typeof PresenterAsk];

export const contains = (directory: string, path: string): boolean =>
  path.startsWith(directory === "/" ? directory : `${directory}/`);

/** What the presenter of a path is asked before an item is read or written. */
export function asksFor(item: AccessItem, presented: string, batched: boolean): PresenterAsk[] {
  const same = item.path === presented,
    inside = contains(item.path, presented),
    asks: PresenterAsk[] = [];
  const has = (options: number): boolean => Boolean(item.options & options);
  if (!item.write) {
    if (!same && !(batched && inside)) return asks;
    asks.push(PresenterAsk.RelinquishToReader);
    if (!has(Reading.WithoutChanges)) asks.push(PresenterAsk.Save);
    return asks;
  }
  if (same || (inside && (batched || has(AFFECTS_CONTENTS))))
    asks.push(PresenterAsk.RelinquishToWriter);
  if ((same || inside) && has(REMOVES)) asks.push(PresenterAsk.Delete);
  if ((same || (batched && inside)) && has(Writing.ForMerging)) asks.push(PresenterAsk.Save);
  return asks;
}

/** One coordinated access, from the call that asks for it until its block returns. */
export interface Access {
  readonly coordinator: number;
  readonly thread: number;
  readonly purpose: string;
  readonly items: readonly AccessItem[];
  /** Presenters that have not answered yet. */
  readonly asked: Set<number>;
  /** Blocks that tell presenters the access is over. */
  readonly reacquire: { readonly presenter: number; readonly block: number }[];
  presenter: number;
  asking: boolean;
  running: boolean;
  /** Its thread stopped waiting and is about to come back for the next pass. */
  resumed: boolean;
  /** The NSError a presenter answered with. */
  failure: number;
}

function excludes(first: AccessItem, second: AccessItem): boolean {
  if (first.path === second.path) return first.write || second.write;
  return [
    [first, second],
    [second, first],
  ].some(
    ([outer, inner]) =>
      outer?.write && inner && outer.options & AFFECTS_CONTENTS && contains(outer.path, inner.path),
  );
}

/** Accesses in the order they were asked for; each waits for the earlier ones it conflicts with. */
export class AccessQueue {
  readonly #accesses: Access[] = [];
  add(access: Access): void {
    this.#accesses.push(access);
  }
  end(access: Access): void {
    const index = this.#accesses.indexOf(access);
    if (index >= 0) this.#accesses.splice(index, 1);
  }
  blocked(access: Access): boolean {
    for (const earlier of this.#accesses) {
      if (earlier === access) return false;
      // An access whose presenter has to act first would otherwise wait for that presenter's access.
      if (
        earlier.purpose === access.purpose ||
        earlier.thread === access.thread ||
        earlier.asked.has(access.presenter)
      )
        continue;
      if (earlier.items.some((first) => access.items.some((second) => excludes(first, second))))
        return true;
    }
    return false;
  }
  /** Items of accesses that still wait, which follow a move unless they are to be replaced. */
  waiting(): AccessItem[] {
    return this.#accesses
      .filter((access) => !access.running)
      .flatMap((access) => access.items)
      .filter((item) => !(item.write && item.options & Writing.ForReplacing));
  }
}
