import { DeleteRule, Key, Notice } from "../constants";
import { isToMany, type RelationshipState } from "../model/state";
import { relationshipsOf } from "../model/structure";
import type { Changes } from "../object/changes";
import type { Objects } from "../object/objects";
import {
  newEvent,
  setsOf,
  type ContextState,
  type EventSets,
  type ObjectState,
} from "../object/state";
import type { Contexts } from "./contexts";
import type { UndoRecords } from "./undo";

/** Applies delete rules and announces what changed during an event. */
export class Processing {
  readonly #objects: Objects;
  readonly #changes: Changes;
  constructor(
    private readonly contexts: Contexts,
    private readonly undo: UndoRecords,
  ) {
    this.#objects = contexts.objects;
    this.#changes = contexts.properties.changes;
  }
  install(): void {
    this.contexts.process = (context) => this.process(context);
  }
  async process(context: ContextState): Promise<void> {
    if (context.processing) return;
    context.processing = true;
    let event: EventSets;
    try {
      await this.#propagate(context);
      event = await this.#settled(context);
    } finally {
      context.processing = false;
    }
    const states = new Set(setsOf(event).flatMap((set) => [...set]));
    for (const state of states) await this.#announce(state);
    await this.undo.register(context, event);
    await this.#post(context, event);
    for (const listener of context.listeners) await listener(event);
    for (const state of states) await this.#clear(state);
    for (const set of setsOf(event)) await this.#changes.letAllGo(set);
  }
  /** What to announce: each object once, under what matters most about it. */
  async #settled(context: ContextState): Promise<EventSets> {
    const { event } = context;
    context.event = newEvent();
    for (const state of [...event.updated])
      if (state.deleted || event.inserted.has(state))
        await this.#changes.letGo(event.updated, state);
    for (const state of [...event.refreshed])
      if (state.deleted) await this.#changes.letGo(event.refreshed, state);
    return event;
  }
  /** Moves the old values aside, so that changes observers make start afresh. */
  async #announce(state: ObjectState): Promise<void> {
    const before = state.announced;
    state.announced = state.event;
    state.event = new Map();
    for (const value of before.values()) await this.#changes.drop(value);
  }
  async #clear(state: ObjectState): Promise<void> {
    const { announced } = state;
    state.announced = new Map();
    for (const value of announced.values()) await this.#changes.drop(value);
  }
  async #post(context: ContextState, event: EventSets): Promise<void> {
    const { host } = this.#objects;
    const sets = [
      [Key.Inserted, event.inserted],
      [Key.Updated, event.updated],
      [Key.Deleted, event.deleted],
      [Key.Refreshed, event.refreshed],
      [Key.Invalidated, event.invalidated],
    ] as const;
    const info = sets
      .filter(([, set]) => set.size)
      .map(([key, set]) => [key, host.set([...set].map((state) => state.pointer))] as const);
    if (info.length)
      await host.post(Notice.ObjectsDidChange, context.pointer, host.dictionary(info));
  }
  async #propagate(context: ContextState): Promise<void> {
    // The set grows while cascades delete more.
    for (const state of context.doomed)
      for (const relationship of relationshipsOf(state.entity))
        await this.#apply(context, state, relationship);
    for (const state of [...context.doomed]) {
      if (!context.deleted.has(state)) await this.#objects.detach(state, !context.undoManager);
      await this.#changes.letGo(context.doomed, state);
    }
  }
  async #apply(
    context: ContextState,
    state: ObjectState,
    relationship: RelationshipState,
  ): Promise<void> {
    const { deleteRule, inverse, name } = relationship;
    const cascades = deleteRule === DeleteRule.Cascade;
    if (!cascades && (deleteRule !== DeleteRule.Nullify || !inverse)) return;
    const value = await this.#objects.value(state, name);
    if (!value) return;
    const others = isToMany(relationship) ? [...this.#objects.host.items(value)] : [value];
    for (const pointer of others) {
      const other = this.#objects.states.of(pointer);
      if (other.deleted) continue;
      if (cascades) await this.contexts.delete(context, other);
      else if (inverse) await this.contexts.properties.relationships.unlink(other, inverse, state);
    }
  }
}
