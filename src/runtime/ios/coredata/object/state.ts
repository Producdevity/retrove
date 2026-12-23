import type { EntityState } from "../model/state";
import type { ObjectId, Row } from "../store/cells";
import type { CoordinatorState } from "../store/coordinator";
import type { StoreState } from "../store/state";

/** What an object held before it changed: a retained value, or the retained members. */
export type OldValue = number | readonly number[];

export interface ObjectState {
  readonly pointer: number;
  readonly entity: EntityState;
  id: ObjectId;
  context: ContextState | undefined;
  /** The record as last read or saved; none for an object that was never saved. */
  row: Row | undefined;
  fault: boolean;
  /** Retained values by property name; those of a record appear when they are first asked for. */
  readonly values: Map<string, number>;
  /** The members of the to-many relationships in `values`, for quick lookups. */
  readonly members: Map<string, Set<number>>;
  /** The members the store had when a to-many relationship was read. */
  readonly stored: Map<string, readonly ObjectId[]>;
  inserted: boolean;
  updated: boolean;
  deleted: boolean;
  /** The properties changed since the last save. */
  readonly changed: Set<string>;
  /** What the properties changed since the last processing held before. */
  event: Map<string, OldValue>;
  /** The same for the changes being announced. */
  announced: Map<string, OldValue>;
  /** Changes announced by willChangeValueForKey: and not finished. */
  readonly pending: Map<string, OldValue[]>;
  /** The store the app chose for a new object. */
  store: StoreState | undefined;
}
export interface ChangeSets {
  readonly inserted: Set<ObjectState>;
  readonly updated: Set<ObjectState>;
  readonly deleted: Set<ObjectState>;
}
export interface EventSets extends ChangeSets {
  readonly refreshed: Set<ObjectState>;
  readonly invalidated: Set<ObjectState>;
}
/** Hears about the changes of a context each time it has processed them. */
export type ChangeListener = (changes: EventSets) => Promise<void>;

export const Concurrency = { Confinement: 0, Private: 1, Main: 2 } as const;

export interface ContextState extends ChangeSets {
  readonly pointer: number;
  readonly concurrency: number;
  coordinator: CoordinatorState | undefined;
  parent: ContextState | undefined;
  /** The objects the context knows, by the identity of their ids. */
  readonly objects: Map<ObjectId, ObjectState>;
  /** The changes since the last processing; the sets hold on to their objects. */
  event: EventSets;
  /** Deleted objects whose delete rules have not been applied, held as well. */
  readonly doomed: Set<ObjectState>;
  /** Objects whose records must not have changed at the next save, held as well. */
  readonly watched: Set<ObjectState>;
  processing: boolean;
  scheduled: boolean;
  /** Retained guest objects, or 0. */
  undoManager: number;
  mergePolicy: number;
  userInfo: number;
  lock: number;
  propagates: boolean;
  retains: boolean;
  staleness: number;
  /** Set while undoing, rolling back or saving, when changes are not recorded for undo. */
  quiet: number;
  readonly listeners: Set<ChangeListener>;
  /** A private context's dispatch queue, or 0, and the thread running its blocks. */
  queue: number;
  owner: number;
}
export const newEvent = (): EventSets => ({
  inserted: new Set(),
  updated: new Set(),
  deleted: new Set(),
  refreshed: new Set(),
  invalidated: new Set(),
});
export const setsOf = (event: EventSets): Set<ObjectState>[] => [
  ...[event.inserted, event.updated, event.deleted, event.refreshed, event.invalidated],
];
export const newContext = (pointer: number, concurrency: number): ContextState => ({
  ...{ pointer, concurrency, coordinator: undefined, parent: undefined, objects: new Map() },
  ...{ inserted: new Set(), updated: new Set(), deleted: new Set(), event: newEvent() },
  ...{ doomed: new Set(), watched: new Set(), processing: false },
  ...{ scheduled: false, undoManager: 0, mergePolicy: 0, userInfo: 0, lock: 0 },
  ...{ propagates: true, retains: false, staleness: -1, quiet: 0 },
  ...{ listeners: new Set(), queue: 0, owner: 0 },
});
export const newObject = (pointer: number, entity: EntityState, id: ObjectId): ObjectState => ({
  ...{ pointer, entity, id, context: undefined, row: undefined, fault: false },
  ...{ values: new Map(), members: new Map(), stored: new Map() },
  ...{ inserted: false, updated: false, deleted: false },
  ...{
    changed: new Set(),
    event: new Map(),
    announced: new Map(),
    pending: new Map(),
    store: undefined,
  },
});
export const hasChanges = (context: ContextState): boolean =>
  context.inserted.size + context.updated.size + context.deleted.size > 0;
