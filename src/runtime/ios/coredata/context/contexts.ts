import { CdClass } from "../constants";
import { invalid, Table } from "../host";
import { propertiesOf } from "../model/structure";
import { MAIN_THREAD } from "../../objc/object-ownership";
import type { Objects } from "../object/objects";
import type { Properties } from "../object/properties";
import { Concurrency, setsOf, type ContextState, type ObjectState } from "../object/state";

/** The contexts of an app, and how objects enter and leave them. */
export class Contexts {
  readonly table = new Table<ContextState>(CdClass.Context);
  readonly objects: Objects;
  /** Processes the changes of an event; the processing code installs it. */
  process: (context: ContextState) => Promise<void> = () => Promise.resolve();
  constructor(readonly properties: Properties) {
    this.objects = properties.objects;
    properties.changes.schedule = (context) => this.schedule(context);
  }
  /** Processes the changes when the event ends, as only the main thread's run loop tells. */
  schedule(context: ContextState): void {
    const { host } = this.objects;
    if (context.scheduled || context.concurrency === Concurrency.Private) return;
    if (host.core.ownership.threadId() !== MAIN_THREAD) return;
    context.scheduled = true;
    host.service.later(async () => {
      context.scheduled = false;
      if (this.table.find(context.pointer) === context) await this.process(context);
    });
  }
  async insert(context: ContextState, state: ObjectState): Promise<void> {
    if (state.context === context && !state.deleted) return;
    if (state.context && state.context !== context)
      throw invalid("An object cannot be inserted into more than one managed object context");
    this.adopt(context, state);
    await this.objects.hook(state, "awakeFromInsert");
  }
  /** Makes an object a new one of the context without telling it. */
  adopt(context: ContextState, state: ObjectState): void {
    const { changes } = this.properties;
    if (!state.context) this.objects.register(context, state);
    state.inserted = true;
    state.deleted = false;
    changes.hold(context.inserted, state);
    changes.hold(context.event.inserted, state);
    this.schedule(context);
  }
  async delete(context: ContextState, state: ObjectState): Promise<void> {
    if (state.context !== context)
      throw invalid("An NSManagedObjectContext cannot delete objects in other contexts.");
    if (state.deleted) return;
    const { changes } = this.properties;
    await this.objects.fire(state);
    // An object that may come back needs its values, which the store will have lost by then.
    if (context.undoManager)
      for (const name of propertiesOf(state.entity).keys()) await this.objects.value(state, name);
    await this.objects.hook(state, "prepareForDeletion");
    if (state.deleted) return;
    state.deleted = true;
    changes.hold(context.doomed, state);
    if (state.inserted) {
      state.inserted = false;
      await changes.letGo(context.inserted, state);
      if (context.event.inserted.has(state)) await changes.letGo(context.event.inserted, state);
      else changes.hold(context.event.deleted, state);
    } else {
      state.updated = false;
      await changes.letGo(context.updated, state);
      changes.hold(context.deleted, state);
      changes.hold(context.event.deleted, state);
    }
    this.schedule(context);
  }
  /** Forgets all changes; the objects keep what they hold. */
  async clearChanges(context: ContextState): Promise<void> {
    const { changes } = this.properties;
    const { inserted, updated, deleted, event, doomed, watched } = context;
    for (const state of [...inserted, ...updated, ...deleted, ...doomed]) {
      state.inserted = false;
      state.updated = false;
      state.deleted = false;
    }
    for (const set of [inserted, updated, deleted, doomed, watched, ...setsOf(event)])
      await changes.letAllGo(set);
  }
  /** Lets go of every object. */
  async reset(context: ContextState): Promise<void> {
    const { host } = this.objects;
    const states = [...context.objects.values()];
    for (const state of states) host.retain(state.pointer);
    await this.clearChanges(context);
    for (const state of states) {
      await this.objects.detach(state);
      await host.release(state.pointer);
    }
  }
}
