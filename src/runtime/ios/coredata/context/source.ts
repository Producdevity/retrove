import { CoreDataError } from "../errors";
import { ErrorCode } from "../constants";
import type { RelationshipState } from "../model/state";
import { isToMany } from "../model/state";
import { attributesOf, relationshipsOf } from "../model/structure";
import type { Cell, ObjectId, Row } from "../store/cells";
import type { CoordinatorState } from "../store/coordinator";
import type { StoreState } from "../store/state";
import type { Maybe, Objects } from "../object/objects";
import type { ContextState } from "../object/state";
import type { ReadExternal } from "../object/values";

/** Where a context's records come from. */
export interface RowSource {
  readonly row: (id: ObjectId) => Maybe<Row | undefined>;
  readonly related: (id: ObjectId, relationship: RelationshipState) => Maybe<readonly ObjectId[]>;
  readonly external?: (id: ObjectId) => ReadExternal | undefined;
}
/** The store that holds a record, if the context's coordinator still has it. */
export function storeOf(context: ContextState, id: ObjectId): StoreState | undefined {
  let top = context;
  while (top.parent) top = top.parent;
  return top.coordinator?.stores.find((store) => store === id.store);
}
/** Values too large for the database lie in a folder beside it. */
export function externalFiles(
  readFile: Objects["readFile"],
  store: StoreState,
): ReadExternal | undefined {
  const { path } = store.settings;
  if (path === undefined) return undefined;
  const at = path.lastIndexOf("/") + 1,
    name = path.slice(at).replace(/\.[^.]*$/u, "");
  const folder = `${path.slice(0, at)}.${name}_SUPPORT/_EXTERNAL_DATA/`;
  return (file) => readFile(folder + file);
}
function stores(objects: Objects, context: ContextState): RowSource {
  return {
    row: (id) => storeOf(context, id)?.records.row(id),
    related: (id, relationship) => storeOf(context, id)?.records.related(id, relationship) ?? [],
    external: (id) => {
      const store = storeOf(context, id);
      return store && externalFiles(objects.readFile, store);
    },
  };
}
/** The records of a context whose changes go to a parent context, in the parent's present state. */
function parent(objects: Objects, context: ContextState): RowSource {
  return {
    row: async (id) => {
      const state = objects.object(context, id);
      if (state.deleted) return undefined;
      await objects.fire(state);
      const cells = new Map<string, Cell>();
      for (const attribute of attributesOf(state.entity)) {
        const value = await objects.value(state, attribute.name);
        cells.set(attribute.name, await objects.codec.cell(attribute, value));
      }
      for (const relationship of relationshipsOf(state.entity))
        if (!isToMany(relationship)) {
          const target = await objects.value(state, relationship.name);
          cells.set(relationship.name, target ? objects.states.of(target).id.current : null);
        }
      return { id: state.id.current, version: 0, cells };
    },
    related: async (id, relationship) => {
      const state = objects.object(context, id),
        collection = await objects.value(state, relationship.name);
      return objects.host.items(collection).map((member) => objects.states.of(member).id.current);
    },
  };
}
const sources = new WeakMap<ContextState, RowSource>();

export function sourceOf(objects: Objects, context: ContextState): RowSource {
  let source = sources.get(context);
  if (!source) {
    source = context.parent ? parent(objects, context.parent) : stores(objects, context);
    sources.set(context, source);
  }
  return source;
}
/** Has a context look for its records anew after it got another coordinator or parent. */
export const forgetSource = (context: ContextState): void => void sources.delete(context);

/** The coordinator behind a context, through its parents. */
export function requireCoordinator(context: ContextState): CoordinatorState {
  let top = context;
  while (top.parent) top = top.parent;
  if (!top.coordinator)
    throw new CoreDataError(
      ErrorCode.Operation,
      "This NSManagedObjectContext has no persistent stores",
    );
  return top.coordinator;
}
