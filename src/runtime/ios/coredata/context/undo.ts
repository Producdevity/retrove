import { CdClass, ROOT_CLASS } from "../constants";
import { Table } from "../host";
import { Argument } from "../../objc/host";
import type { ContextState, EventSets, ObjectState, OldValue } from "../object/state";
import type { Contexts } from "./contexts";

const BOX = "_CDUndoRecord";
const REVERT = "_undoChanges:";

interface UndoRecord {
  readonly inserted: readonly ObjectState[];
  readonly deleted: readonly ObjectState[];
  readonly values: readonly (readonly [ObjectState, ReadonlyMap<string, OldValue>])[];
}
/** Hands what each event changed to the context's undo manager, and takes it back. */
export class UndoRecords {
  readonly #records = new Table<UndoRecord>(BOX);
  constructor(private readonly contexts: Contexts) {
    const { host } = contexts.objects;
    host.core.registry.hostClass(BOX, ROOT_CLASS);
    host.method(BOX, false, "dealloc", async (self) => {
      const record = this.#records.find(self);
      this.#records.delete(self);
      if (record) await this.#discard(record);
      await host.inherited(ROOT_CLASS, "dealloc", self, []);
    });
    host.method(CdClass.Context, false, REVERT, (self, args) =>
      this.#revert(contexts.table.of(self), this.#records.of(args(Argument.First))),
    );
  }
  async #discard(record: UndoRecord): Promise<void> {
    const { host } = this.contexts.objects,
      { changes } = this.contexts.properties;
    for (const [state, values] of record.values) {
      for (const value of values.values()) await changes.drop(value);
      await host.release(state.pointer);
    }
    for (const state of [...record.inserted, ...record.deleted]) await host.release(state.pointer);
  }
  async register(context: ContextState, event: EventSets): Promise<void> {
    const { undoManager } = context,
      { host } = this.contexts.objects;
    const [inserted, deleted] = [[...event.inserted], [...event.deleted]];
    const touched = new Set([...inserted, ...deleted, ...event.updated]);
    const values = [...touched].filter((state) => state.announced.size);
    if (!undoManager || context.quiet || !(inserted.length + deleted.length + values.length))
      return;
    const kept = (value: OldValue): OldValue => {
      if (typeof value !== "number") return value.map(host.retain);
      return value ? host.retain(value) : 0;
    };
    const record: UndoRecord = {
      ...{ inserted, deleted },
      values: values.map((state) => [
        state,
        new Map([...state.announced].map(([key, value]) => [key, kept(value)])),
      ]),
    };
    for (const state of [...inserted, ...deleted, ...values]) host.retain(state.pointer);
    const box = host.make(BOX);
    this.#records.set(box, record);
    await host.send(undoManager, "registerUndoWithTarget:selector:object:", [
      context.pointer,
      host.core.registry.selector(REVERT),
      box,
    ]);
  }
  async #revert(context: ContextState, record: UndoRecord): Promise<void> {
    const { contexts } = this,
      { changes } = contexts.properties;
    for (const state of record.deleted) await this.#restore(context, state);
    for (const [state, values] of record.values)
      for (const [key, value] of values) {
        changes.capture(state, key);
        await this.#put(state, key, value);
        changes.mark(state, key);
      }
    for (const state of record.inserted) await this.#withdraw(context, state);
    await contexts.process(context);
  }
  /** Brings a deleted object back, as a new one when the store has forgotten it. */
  async #restore(context: ContextState, state: ObjectState): Promise<void> {
    const { changes } = this.contexts.properties;
    if (context.deleted.has(state)) {
      state.deleted = false;
      changes.hold(context.event.inserted, state);
      await changes.letGo(context.deleted, state);
      if (state.changed.size) changes.update(context, state);
      return;
    }
    state.row = undefined;
    state.id = this.contexts.objects.stores.temporaryId(state.entity);
    this.contexts.adopt(context, state);
  }
  /** Takes a new object away again, or deletes one that has been saved since. */
  async #withdraw(context: ContextState, state: ObjectState): Promise<void> {
    const { changes } = this.contexts.properties;
    state.deleted = true;
    changes.hold(context.event.deleted, state);
    if (!state.inserted) {
      changes.hold(context.deleted, state);
      state.updated = false;
      return changes.letGo(context.updated, state);
    }
    state.inserted = false;
    await changes.letGo(context.inserted, state);
    await this.contexts.objects.detach(state, false);
  }
  async #put(state: ObjectState, key: string, value: OldValue): Promise<void> {
    const { objects, properties } = this.contexts;
    if (typeof value === "number") return properties.changes.store(state, key, value);
    const relationship = properties.relationship(state, key),
      old = state.values.get(key) ?? 0;
    objects.fill(state, relationship, value);
    if (old) await objects.host.release(old);
  }
}
