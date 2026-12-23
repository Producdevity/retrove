import { Key } from "../constants";
import { isToMany } from "../model/state";
import { relationshipNamed } from "../model/structure";
import type { ContextState, ObjectState } from "../object/state";
import type { ObjectId } from "../store/cells";
import type { Contexts } from "./contexts";

/** Brings the objects of a context up to date with its store or with another context. */
export class Refreshing {
  constructor(private readonly contexts: Contexts) {}

  async refresh(context: ContextState, state: ObjectState, merges: boolean): Promise<void> {
    const { objects } = this.contexts,
      { changes } = this.contexts.properties;
    if (state.inserted || state.context !== context) return;
    changes.hold(context.event.refreshed, state);
    this.contexts.schedule(context);
    if (!merges || !state.changed.size) {
      await objects.turnIntoFault(state);
      state.updated = false;
      await changes.letGo(context.updated, state);
      return;
    }
    const row = await objects.record(context, state.id);
    if (!row) return;
    for (const key of [...state.values.keys()])
      if (!state.changed.has(key)) await objects.forget(state, key);
      else if (state.members.has(key)) await this.#rebase(state, key);
    state.row = row;
  }
  /** Applies the members added and removed here to what the store lists now. */
  async #rebase(state: ObjectState, key: string): Promise<void> {
    const { objects } = this.contexts,
      { host } = objects,
      relationship = relationshipNamed(state.entity, key);
    if (!relationship || !isToMany(relationship) || !state.context) return;
    const { context } = state;
    const before = new Set(
      (state.stored.get(key) ?? []).map((id) => objects.object(context, id).pointer),
    );
    const mine = [...host.items(state.values.get(key) ?? 0)];
    for (const pointer of mine) host.retain(pointer);
    const now = new Set(mine),
      added = mine.filter((pointer) => !before.has(pointer));
    await objects.forget(state, key);
    const collection = await objects.value(state, key);
    const members = [...host.items(collection)].filter(
      (pointer) => now.has(pointer) || !before.has(pointer),
    );
    objects.fill(state, relationship, [...new Set([...members, ...added])]);
    await host.release(collection);
    state.changed.add(key);
    for (const pointer of mine) await host.release(pointer);
  }
  /** Discards every change. */
  async rollback(context: ContextState): Promise<void> {
    const { objects } = this.contexts,
      { changes } = this.contexts.properties,
      { host } = objects;
    const [inserted, changed] = [
      [...context.inserted],
      [...context.updated, ...context.deleted, ...context.doomed],
    ];
    for (const state of [...inserted, ...changed]) host.retain(state.pointer);
    await this.contexts.clearChanges(context);
    if (context.undoManager)
      await host.send(context.undoManager, "removeAllActionsWithTarget:", [context.pointer]);
    for (const state of inserted) {
      changes.hold(context.event.deleted, state);
      await objects.detach(state);
    }
    for (const state of changed)
      if (state.row || state.fault) await this.refresh(context, state, false);
    for (const state of [...inserted, ...changed]) await host.release(state.pointer);
    await this.contexts.process(context);
  }
  /** Takes over what another context saved, from its NSManagedObjectContextDidSaveNotification. */
  async merge(context: ContextState, notification: number): Promise<void> {
    const { objects } = this.contexts,
      { host } = objects,
      { changes } = this.contexts.properties;
    const info = await host.object(notification, "userInfo");
    const ids = async (key: string): Promise<ObjectId[]> => {
      const set = info ? await host.object(info, "objectForKey:", [host.string(key)]) : 0;
      return set ? host.items(set).flatMap((member) => this.#local(context, member) ?? []) : [];
    };
    const known = (id: ObjectId) => context.objects.get(id.current.identity);
    for (const id of await ids(Key.Inserted)) {
      changes.hold(context.event.inserted, objects.object(context, id));
      this.contexts.schedule(context);
    }
    for (const id of await ids(Key.Updated)) {
      const state = known(id);
      if (state && !state.deleted) await this.refresh(context, state, true);
    }
    for (const id of await ids(Key.Deleted)) await this.#deleted(context, known(id));
    await this.contexts.process(context);
  }
  /** Drops an object another context deleted, with nothing left to save about it. */
  async #deleted(context: ContextState, state: ObjectState | undefined): Promise<void> {
    if (!state) return;
    const { objects } = this.contexts,
      { host } = objects,
      { changes } = this.contexts.properties;
    host.retain(state.pointer);
    state.deleted = true;
    state.updated = false;
    changes.hold(context.event.deleted, state);
    this.contexts.schedule(context);
    await changes.letGo(context.updated, state);
    await changes.letGo(context.deleted, state);
    await objects.detach(state, false);
    await host.release(state.pointer);
  }
  #local(context: ContextState, member: number): ObjectId | undefined {
    const { states, stores } = this.contexts.objects;
    const id = states.find(member)?.id ?? stores.ids.find(member);
    let top = context;
    while (top.parent) top = top.parent;
    return id && top.coordinator && stores.localized(top.coordinator, id);
  }
}
