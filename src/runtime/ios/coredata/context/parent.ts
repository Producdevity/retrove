import { invalid } from "../host";
import { isToMany } from "../model/state";
import { propertiesOf } from "../model/structure";
import { newObject, type ContextState, type ObjectState } from "../object/state";
import type { Contexts } from "./contexts";
import type { Written } from "./saving";

/** Saves a context by making its changes in the parent context, on the parent's queue. */
export class ParentSave {
  constructor(private readonly contexts: Contexts) {}

  async push(context: ContextState, parent: ContextState): Promise<Written> {
    const written = {
      inserted: [...context.inserted],
      updated: [...context.updated],
      deleted: [...context.deleted],
    };
    const { objects } = this.contexts;
    for (const state of written.inserted) await this.#create(parent, state);
    for (const state of [...written.inserted, ...written.updated])
      await this.#copy(state, objects.object(parent, state.id.current));
    for (const state of written.deleted) {
      const twin = objects.object(parent, state.id.current);
      await this.contexts.delete(parent, twin);
    }
    await this.contexts.process(parent);
    return written;
  }
  async #create(parent: ContextState, state: ObjectState): Promise<void> {
    const { objects } = this.contexts,
      { host } = objects;
    if (parent.objects.has(state.id.identity)) return;
    const pointer = host.core.ownership.alloc(objects.classes.of(state.entity)),
      twin = objects.states.set(pointer, newObject(pointer, state.entity, state.id));
    twin.store = state.store;
    host.autorelease(pointer);
    await this.contexts.insert(parent, twin);
  }
  /** Sets on the parent's object what changed in the child's. */
  async #copy(state: ObjectState, twin: ObjectState): Promise<void> {
    const { objects, properties } = this.contexts;
    const twinOf = (pointer: number): number => {
      const { id } = objects.states.of(pointer);
      if (!twin.context) throw invalid("The parent context has lost an object");
      return objects.object(twin.context, id.current).pointer;
    };
    for (const property of propertiesOf(state.entity).values()) {
      if (property.kind === "fetched" || property.kind === "expression") continue;
      if (state.row && !state.changed.has(property.name)) continue;
      const value = await objects.value(state, property.name);
      if (property.kind === "attribute") await properties.set(twin, property, value);
      else if (!isToMany(property))
        await properties.relationships.setToOne(twin, property, value ? twinOf(value) : 0);
      else {
        const members = value ? objects.host.items(value).map(twinOf) : [];
        await properties.relationships.replace(twin, property, members);
      }
    }
  }
}
