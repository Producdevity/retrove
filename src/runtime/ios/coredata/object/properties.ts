import { inconsistent, invalid } from "../host";
import { isToMany, type PropertyState, type RelationshipState } from "../model/state";
import type { Changes } from "./changes";
import { whenReady, type Maybe, type Objects } from "./objects";
import type { Relationships } from "./relationships";
import type { ObjectState, OldValue } from "./state";

const COPY = "copyWithZone:";

/** Reading and writing the modelled properties of managed objects. */
export class Properties {
  readonly objects: Objects;
  constructor(
    readonly changes: Changes,
    readonly relationships: Relationships,
  ) {
    this.objects = changes.objects;
  }
  /** A value the caller may keep for the rest of the event. */
  get(state: ObjectState, key: string): Maybe<number> {
    const { host } = this.objects;
    return whenReady(this.objects.value(state, key), (value) =>
      value ? host.autorelease(host.retain(value)) : 0,
    );
  }
  async set(state: ObjectState, property: PropertyState, value: number): Promise<void> {
    await this.objects.fire(state);
    if (property.kind === "relationship") {
      if (isToMany(property))
        await this.relationships.replace(state, property, this.#collection(property, value));
      else await this.relationships.setToOne(state, property, value);
    } else if (property.kind === "attribute") {
      this.objects.codec.check(property, value);
      await this.objects.value(state, property.name);
      const copy = await this.#copied(value);
      await this.changes.replace(state, property.name, copy);
      if (copy) await this.objects.host.release(copy);
    } else throw invalid(`Property '${property.name}' cannot be set`);
  }
  /** Attributes keep a copy, so a mutable value the app goes on changing has no effect. */
  async #copied(value: number): Promise<number> {
    const { host } = this.objects;
    if (!value) return 0;
    if (host.responds(value, COPY) || host.responds(value, "copy"))
      return host.object(value, "copy");
    return host.retain(value);
  }
  #collection(relationship: RelationshipState, value: number): number[] {
    if (!value) return [];
    const { host } = this.objects,
      wanted = relationship.ordered ? "NSOrderedSet" : "NSSet";
    if (!host.isKind(value, wanted))
      throw invalid(
        `Unacceptable type of value for to-many relationship: property = "${relationship.name}"; desired type = ${wanted}; given type = ${host.className(host.classOf(value))}.`,
      );
    return [...host.items(value)];
  }
  /** Stores a value without telling anyone, as custom accessors do between the notifications. */
  async setPrimitive(state: ObjectState, property: PropertyState, value: number): Promise<void> {
    await this.objects.fire(state);
    const { host } = this.objects;
    if (property.kind !== "relationship" || !isToMany(property))
      return this.changes.store(state, property.name, value);
    const members = this.#collection(property, value),
      old = state.values.get(property.name) ?? 0;
    this.objects.fill(state, property, members);
    if (old) await host.release(old);
  }
  /** What willChangeValueForKey: does to a modelled property. */
  async begin(state: ObjectState, key: string): Promise<void> {
    if (!this.#tracked(state, key)) return;
    await this.objects.value(state, key);
    const waiting = state.pending.get(key) ?? [];
    waiting.push(this.changes.held(state, key));
    state.pending.set(key, waiting);
  }
  /** What didChangeValueForKey: does to a modelled property. */
  async finish(state: ObjectState, key: string): Promise<void> {
    if (!this.#tracked(state, key)) return;
    const old = state.pending.get(key)?.pop();
    if (old === undefined) return;
    if (state.context && !state.event.has(key)) state.event.set(key, this.#kept(old));
    this.changes.mark(state, key);
    await this.relationships.settle(state, key, [old].flat().filter(Boolean));
    await this.changes.drop(old);
  }
  #kept(old: OldValue): OldValue {
    const { retain } = this.objects.host;
    if (typeof old !== "number") return old.map(retain);
    return old ? retain(old) : 0;
  }
  #tracked(state: ObjectState, key: string): boolean {
    const property = this.objects.property(state, key);
    return property !== undefined && property.kind !== "fetched";
  }
  relationship(state: ObjectState, key: string): RelationshipState {
    const property = this.objects.property(state, key);
    if (property?.kind !== "relationship" || !isToMany(property))
      throw inconsistent(`Property '${key}' is not a to-many relationship`);
    return property;
  }
}
