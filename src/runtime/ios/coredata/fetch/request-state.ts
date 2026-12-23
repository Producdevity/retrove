import type { EntityState } from "../model/state";

/** NSFetchRequestResultType. */
export const ResultType = { Objects: 0, ObjectIds: 1, Dictionaries: 2, Count: 4 } as const;
/** What an NSFetchRequest asks for; object fields are retained guest objects or 0. */
export interface RequestState {
  entity: EntityState | undefined;
  /** The name of an entity to find in the context's model. */
  entityName: string | undefined;
  predicate: number;
  sortDescriptors: number;
  limit: number;
  offset: number;
  batchSize: number;
  resultType: number;
  includesSubentities: boolean;
  includesPropertyValues: boolean;
  includesPendingChanges: boolean;
  returnsFaults: boolean;
  distinct: boolean;
  refreshes: boolean;
  properties: number;
  groupBy: number;
  having: number;
  prefetch: number;
  stores: number;
}
export const NO_REQUEST: Readonly<RequestState> = {
  ...{ entity: undefined, entityName: undefined, predicate: 0, sortDescriptors: 0 },
  ...{ limit: 0, offset: 0, batchSize: 0, resultType: ResultType.Objects },
  ...{ includesSubentities: true, includesPropertyValues: true, includesPendingChanges: true },
  ...{ returnsFaults: true, distinct: false, refreshes: false },
  ...{ properties: 0, groupBy: 0, having: 0, prefetch: 0, stores: 0 },
};
/** The fields that hold a retained guest object. */
export const HELD_FIELDS = [
  "predicate",
  "sortDescriptors",
  "properties",
  "groupBy",
  "having",
  "prefetch",
  "stores",
] as const;
export type HeldField = (typeof HELD_FIELDS)[number];
