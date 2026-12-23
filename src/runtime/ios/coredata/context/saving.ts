import { ErrorCode, Key, Notice } from "../constants";
import { CoreDataError } from "../errors";
import { isToMany, type PropertyState } from "../model/state";
import { propertiesOf, relationshipsOf } from "../model/structure";
import type { Objects } from "../object/objects";
import { changedProperties, presentCell } from "../object/snapshots";
import { hasChanges, type ContextState, type ObjectState } from "../object/state";
import { Validate, type Validator } from "../object/validation";
import type { Cell, LinkChange, ObjectId, RowChange } from "../store/cells";
import { commit } from "../store/changes";
import { storeFor, type CoordinatorState } from "../store/coordinator";
import type { StoreState } from "../store/state";
import type { Conflicts } from "./conflicts";
import type { Contexts } from "./contexts";
import { requireCoordinator } from "./source";

/** Changes made in willSave lead to more rounds; Core Data gives up at some point as well. */
const MAX_ROUNDS = 1000;
interface StoreChanges {
  readonly inserted: RowChange[];
  readonly updated: RowChange[];
  readonly deleted: ObjectId[];
}
export interface Written {
  readonly inserted: readonly ObjectState[];
  readonly updated: readonly ObjectState[];
  readonly deleted: readonly ObjectState[];
}

/** The steps that save a context. */
export class Saving {
  readonly #objects: Objects;
  constructor(
    private readonly contexts: Contexts,
    private readonly validator: Validator,
    private readonly conflicts: Conflicts,
  ) {
    this.#objects = contexts.objects;
  }
  /** Makes the context's changes fit to be saved; false when there are none. */
  async prepare(context: ContextState): Promise<boolean> {
    const { host } = this.#objects;
    await this.contexts.process(context);
    if (!hasChanges(context)) return false;
    await host.post(Notice.WillSave, context.pointer);
    await this.#announce(context);
    await this.#forgetDeleted(context);
    await this.#validate(context);
    // Methods of the app that validate may have changed relationships as well.
    await this.#forgetDeleted(context);
    return hasChanges(context);
  }
  /** Lets every changed object prepare itself, and those that change as they do. */
  async #announce(context: ContextState): Promise<void> {
    const told = new Set<ObjectState>();
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const waiting = [...context.inserted, ...context.updated, ...context.deleted].filter(
        (state) => !told.has(state),
      );
      if (!waiting.length) return;
      for (const state of waiting) {
        told.add(state);
        await this.#objects.hook(state, "willSave");
      }
      await this.contexts.process(context);
    }
  }
  /** Relationships set to objects that go with this save become nil. */
  async #forgetDeleted(context: ContextState): Promise<void> {
    const { relationships } = this.contexts.properties;
    let changed = false;
    for (const state of [...context.inserted, ...context.updated])
      for (const relationship of relationshipsOf(state.entity))
        if (await relationships.forgetDeleted(state, relationship)) changed = true;
    if (changed) await this.contexts.process(context);
  }
  async #validate(context: ContextState): Promise<void> {
    const errors: number[] = [];
    for (const [states, selector] of [
      [context.deleted, Validate.Delete],
      [context.inserted, Validate.Insert],
      [context.updated, Validate.Update],
    ] as const)
      for (const state of [...states])
        errors.push(...(await this.validator.check(state, selector)));
    await this.validator.require(errors);
    await this.contexts.process(context);
  }
  /** Gives new objects their permanent ids. */
  obtainIds(context: ContextState, states: Iterable<ObjectState>): void {
    const coordinator = requireCoordinator(context),
      groups = new Map<StoreState, ObjectState[]>();
    for (const state of states) {
      if (!state.id.current.temporary) continue;
      const store = this.#storeOf(coordinator, state);
      const group = groups.get(store) ?? [];
      group.push(state);
      groups.set(store, group);
    }
    for (const [store, group] of groups)
      for (const state of group) {
        const [id] = store.newIds(state.entity, 1);
        if (id) state.id.current.become(id);
      }
  }
  #storeOf(coordinator: CoordinatorState, state: ObjectState): StoreState {
    const { entity } = state;
    const store = state.store ?? storeFor(coordinator, entity);
    if (!store)
      throw new CoreDataError(
        ErrorCode.Operation,
        coordinator.stores.length
          ? `No writable store holds entity ${entity.name}`
          : "This NSPersistentStoreCoordinator has no persistent stores.  It cannot perform a save operation.",
      );
    return store;
  }
  /** Writes the changes to the stores. */
  async store(context: ContextState): Promise<Written> {
    const coordinator = requireCoordinator(context);
    for (const state of context.deleted) this.#readOnly(coordinator, state);
    for (const state of context.updated) this.#readOnly(coordinator, state);
    await this.conflicts.resolve(context);
    this.obtainIds(context, context.inserted);
    const written = {
      inserted: [...context.inserted],
      updated: [...context.updated],
      deleted: [...context.deleted],
    };
    const byStore = new Map<StoreState, StoreChanges>();
    const of = (state: ObjectState): StoreChanges => {
      const store = coordinator.stores.find((candidate) => candidate === state.id.current.store);
      if (!store)
        throw new CoreDataError(ErrorCode.Save, `The store of ${state.entity.name} is gone`);
      let changes = byStore.get(store);
      if (!changes) byStore.set(store, (changes = { inserted: [], updated: [], deleted: [] }));
      return changes;
    };
    for (const state of written.inserted) of(state).inserted.push(await this.#record(state));
    for (const state of written.updated) {
      const change = await this.#record(state);
      if (change.cells.size || change.links.size) of(state).updated.push(change);
    }
    for (const state of written.deleted) of(state).deleted.push(state.id.current);
    await commit(byStore);
    return written;
  }
  #readOnly(coordinator: CoordinatorState, { id, entity }: ObjectState): void {
    const store = coordinator.stores.find((candidate) => candidate === id.current.store);
    if (store?.readOnly)
      throw new CoreDataError(ErrorCode.Save, `The store of ${entity.name} is read only`);
  }
  /** What the store has to write for an object. */
  async #record(state: ObjectState): Promise<RowChange> {
    const cells = new Map<string, Cell>(),
      links = new Map<string, LinkChange>();
    const wanted: Iterable<PropertyState> = state.row
      ? await changedProperties(this.#objects, state)
      : propertiesOf(state.entity).values();
    for (const property of wanted) {
      if (property.transient) continue;
      if (
        property.kind === "attribute" ||
        (property.kind === "relationship" && !isToMany(property))
      )
        cells.set(property.name, await presentCell(this.#objects, state, property));
      else if (property.kind === "relationship") {
        const change = this.#links(state, property.name, property.ordered);
        if (change) links.set(property.name, change);
      }
    }
    return { id: state.id.current, cells, links };
  }
  #links(state: ObjectState, name: string, ordered: boolean): LinkChange | undefined {
    const { host, states } = this.#objects,
      collection = state.values.get(name);
    if (collection === undefined) return undefined;
    const now = host.items(collection).map((pointer) => states.of(pointer).id.current),
      before = (state.stored.get(name) ?? []).map((id) => id.current);
    const [present, past] = [new Set(now), new Set(before)];
    const added = now.filter((id) => !past.has(id)),
      removed = before.filter((id) => !present.has(id));
    const moved = ordered && now.some((id, index) => before[index] !== id);
    if (!added.length && !removed.length && !moved) return undefined;
    return { added, removed, order: ordered ? now : undefined };
  }
  /** Makes the saved state the objects' own and says so. */
  async finish(context: ContextState, written: Written): Promise<void> {
    const { host } = this.#objects;
    const all = [...written.inserted, ...written.updated, ...written.deleted];
    for (const state of all) host.retain(state.pointer);
    for (const state of [...written.inserted, ...written.updated]) await this.#settle(state);
    await this.contexts.clearChanges(context);
    for (const state of all) await this.#objects.hook(state, "didSave");
    const info = (
      [
        [Key.Inserted, written.inserted],
        [Key.Updated, written.updated],
        [Key.Deleted, written.deleted],
      ] as const
    ).map(([key, states]) => [key, host.set(states.map((state) => state.pointer))] as const);
    await host.post(Notice.DidSave, context.pointer, host.dictionary(info));
    for (const state of written.deleted) await this.#objects.detach(state, !context.undoManager);
    for (const state of all) await host.release(state.pointer);
  }
  async #settle(state: ObjectState): Promise<void> {
    const { host, states } = this.#objects;
    const { context } = state;
    state.id = state.id.current;
    if (context) state.row = await this.#objects.record(context, state.id);
    for (const [name, collection] of state.values)
      if (state.members.has(name))
        state.stored.set(
          name,
          host.items(collection).map((pointer) => states.of(pointer).id.current),
        );
    state.changed.clear();
  }
}
