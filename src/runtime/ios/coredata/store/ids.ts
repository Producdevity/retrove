import { rootOf } from "../model/structure";
import type { EntityState } from "../model/state";
import { ObjectId, type StoreIdentity } from "./cells";

/** The single id of each record of a store; keys are unique within a root entity. */
export class Ids {
  readonly #roots = new Map<string, Map<number, ObjectId>>();
  constructor(readonly identity: StoreIdentity) {}
  #keys(entity: EntityState): Map<number, ObjectId> {
    const { name } = rootOf(entity);
    let keys = this.#roots.get(name);
    if (!keys) this.#roots.set(name, (keys = new Map<number, ObjectId>()));
    return keys;
  }
  find(entity: EntityState, key: number): ObjectId | undefined {
    return this.#keys(entity).get(key);
  }
  of(entity: EntityState, key: number): ObjectId {
    const keys = this.#keys(entity);
    let id = keys.get(key);
    if (!id) keys.set(key, (id = new ObjectId(this.identity, entity, key)));
    return id;
  }
}
