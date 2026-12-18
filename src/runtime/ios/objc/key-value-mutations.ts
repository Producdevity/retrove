import type { ObjcCore } from "./core";
import type { HostResult } from "./host";

/** NSKeyValueChange. */
export const ChangeKind = { Setting: 1, Insertion: 2, Removal: 3, Replacement: 4 } as const;
/** NSKeyValueSetMutationKind. */
const SetMutation = { Union: 1, Minus: 2, Intersect: 3, Set: 4 } as const;
const SET_KINDS: Record<number, number> = {
  [SetMutation.Union]: ChangeKind.Insertion,
  [SetMutation.Minus]: ChangeKind.Removal,
  [SetMutation.Intersect]: ChangeKind.Removal,
  [SetMutation.Set]: ChangeKind.Replacement,
};
/** A to-many change announced with its kind and either indexes or a set mutation. */
export interface Mutation {
  readonly kind: number;
  readonly indexes: number;
  readonly set?: { readonly mutation: number; readonly objects: number };
}
export function indexedMutation(kind: number, indexes: number): Mutation {
  return { kind, indexes };
}
export function setMutation(mutation: number, objects: number): Mutation {
  return {
    kind: SET_KINDS[mutation] ?? ChangeKind.Setting,
    indexes: 0,
    set: { mutation, objects },
  };
}
export interface Captured {
  /** Retained objects leaving the collection. */
  readonly old: number;
  /** Retained objects a set mutation adds, known only before it runs. */
  readonly added: number;
}
export interface MutationValues {
  readonly before: (collection: number, mutation: Mutation) => Promise<Captured>;
  /** The new objects for an observer's change dictionary, autoreleased or borrowed. */
  readonly after: (collection: number, mutation: Mutation, captured: Captured) => Promise<number>;
}
const pointer = (result: HostResult): number => (typeof result === "number" ? result : 0);

export function mutationValues(core: ObjcCore): MutationValues {
  const { send } = core.messenger;
  const { retain } = core.ownership;
  /** A retained mutable copy of `from` without the members of `without`. */
  const difference = async (from: number, without: number): Promise<number> => {
    if (!from) return 0;
    const copy = pointer(await send(from, "mutableCopy"));
    if (without) await send(copy, "minusSet:", [without]);
    return copy;
  };
  const common = async (from: number, other: number): Promise<number> => {
    if (!from || !other) return 0;
    const copy = pointer(await send(from, "mutableCopy"));
    await send(copy, "intersectSet:", [other]);
    return copy;
  };
  const leaving = async (collection: number, mutation: Mutation): Promise<number> => {
    const { set, kind, indexes } = mutation;
    if (!set) {
      if (kind !== ChangeKind.Removal && kind !== ChangeKind.Replacement) return 0;
      const objects = pointer(await send(collection, "objectsAtIndexes:", [indexes]));
      return objects && retain(objects);
    }
    if (set.mutation === SetMutation.Minus) return common(set.objects, collection);
    if (set.mutation === SetMutation.Union) return 0;
    return difference(collection, set.objects);
  };
  return {
    before: async (collection, mutation) => {
      const { set } = mutation;
      const adds = set && (set.mutation === SetMutation.Union || set.mutation === SetMutation.Set);
      return {
        old: await leaving(collection, mutation),
        added: adds ? await difference(set.objects, collection) : 0,
      };
    },
    after: async (collection, { set, kind, indexes }, captured) => {
      if (set) return captured.added;
      if (kind !== ChangeKind.Insertion && kind !== ChangeKind.Replacement) return 0;
      return pointer(await send(collection, "objectsAtIndexes:", [indexes]));
    },
  };
}
