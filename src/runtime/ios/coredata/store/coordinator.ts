import { CdClass } from "../constants";
import { Table, type CdHost } from "../host";
import type { ModelObjects } from "../model/objects";
import { rootOf } from "../model/structure";
import type { EntityState, ModelState } from "../model/state";
import { ObjectId } from "./cells";
import type { StoreState } from "./state";

const URI_SCHEME = "x-coredata://";
const URI = /^x-coredata:\/\/([^/]*)\/([^/]+)\/([pt])(.+)$/u;

export interface CoordinatorState {
  readonly pointer: number;
  readonly model: ModelState;
  readonly stores: StoreState[];
  /** An NSRecursiveLock made on the first -lock, or 0. */
  lock: number;
}
/** The guest objects of coordinators, stores and object ids. */
export class StoreObjects {
  readonly coordinators = new Table<CoordinatorState>(CdClass.Coordinator);
  readonly stores = new Table<StoreState>(CdClass.Store);
  readonly ids = new Table<ObjectId>(CdClass.ObjectId);
  #temporary = 0;
  constructor(
    readonly host: CdHost,
    readonly models: ModelObjects,
  ) {}
  /** The guest object of an id, which lives as long as the id. */
  id(id: ObjectId): number {
    if (!id.pointer) {
      id.pointer = this.host.alloc(CdClass.ObjectId);
      this.ids.set(id.pointer, id);
    }
    return id.pointer;
  }
  temporaryId(entity: EntityState): ObjectId {
    return new ObjectId(undefined, entity, ++this.#temporary);
  }
  uri(id: ObjectId): string {
    const key = id.temporary ? `t${id.key}` : `p${id.key}`;
    return `${URI_SCHEME}${id.store?.uuid ?? ""}/${id.entity.name}/${key}`;
  }
  /** The id a URI names, when one of the coordinator's stores made it. */
  fromUri(coordinator: CoordinatorState, uri: string): ObjectId | undefined {
    const [, uuid, name, kind, key] = URI.exec(uri) ?? [];
    const store = coordinator.stores.find((candidate) => candidate.uuid === uuid),
      entity = coordinator.model.entities.get(name ?? "");
    if (!store || !entity || kind !== "p" || !store.has(entity)) return undefined;
    const number = Number(key);
    return Number.isSafeInteger(number) ? store.records.id(entity, number) : undefined;
  }
  /** The coordinator's own id for a record that another coordinator may have named. */
  localized(coordinator: CoordinatorState, id: ObjectId): ObjectId | undefined {
    const { current } = id;
    if (current.temporary) return current;
    const store = coordinator.stores.find((candidate) => candidate === current.store);
    if (store) return current;
    const twin = coordinator.stores.find((candidate) => candidate.uuid === current.store?.uuid),
      entity = coordinator.model.entities.get(current.entity.name);
    return twin && entity && twin.has(entity) ? twin.records.id(entity, current.key) : undefined;
  }
}
/** Whether two ids name the same record. */
export function sameId(left: ObjectId, right: ObjectId): boolean {
  const [first, second] = [left.current, right.current];
  if (first === second) return true;
  return (
    !first.temporary &&
    !second.temporary &&
    first.key === second.key &&
    first.store?.uuid === second.store?.uuid &&
    rootOf(first.entity).name === rootOf(second.entity).name
  );
}
/** The store a new object of an entity goes to unless the app assigned one. */
export const storeFor = (
  coordinator: CoordinatorState,
  entity: EntityState,
): StoreState | undefined =>
  coordinator.stores.find((store) => !store.readOnly && store.has(entity));
