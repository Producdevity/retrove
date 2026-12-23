import { invalid } from "../host";
import { isKindOf, relationshipNamed } from "../model/structure";
import { isToMany, type RelationshipState } from "../model/state";
import { SetMutation, type Changes } from "./changes";
import type { Objects } from "./objects";
import type { ObjectState } from "./state";

/**
 * Whether the members of a to-many relationship follow from the other side's records, so that a
 * collection nobody has read need not be read to change it.
 */
const derivable = ({ inverse, ordered }: RelationshipState): boolean =>
  inverse !== undefined && !isToMany(inverse) && !ordered;

/** Changes relationships and keeps both sides of them in step. */
export class Relationships {
  readonly #objects: Objects;
  constructor(readonly changes: Changes) {
    this.#objects = changes.objects;
  }
  /** Refuses an object the relationship cannot lead to. */
  check(state: ObjectState, relationship: RelationshipState, target: number): ObjectState {
    const { host, states } = this.#objects,
      other = states.find(target);
    const { destination, name } = relationship;
    if (!other || (destination && !isKindOf(other.entity, destination))) {
      const kind = isToMany(relationship) ? "to-many" : "to-one";
      const given = other?.entity.name ?? host.className(host.classOf(target));
      throw invalid(
        `Unacceptable type of value for ${kind} relationship: property = "${name}"; desired type = ${destination?.name}; given type = ${given}.`,
      );
    }
    if (state.context !== other.context)
      throw invalid(
        `Illegal attempt to establish a relationship '${name}' between objects in different contexts`,
      );
    return other;
  }
  async setToOne(
    state: ObjectState,
    relationship: RelationshipState,
    target: number,
  ): Promise<void> {
    const other = target ? this.check(state, relationship, target) : undefined;
    const old = await this.#objects.value(state, relationship.name);
    if (old === target) return;
    const { inverse } = relationship;
    if (old && inverse) this.#objects.host.retain(old);
    if (inverse) for (const pointer of [old, target]) await this.#prepare(pointer, inverse);
    await this.changes.replace(state, relationship.name, target);
    if (!inverse) return;
    if (old) {
      await this.unlink(this.#objects.states.of(old), inverse, state);
      await this.#objects.host.release(old);
    }
    if (other) await this.link(other, inverse, state);
  }
  /** Records on `state` that `other` now leads to it, or belongs to it. */
  async link(
    state: ObjectState,
    relationship: RelationshipState,
    other: ObjectState,
  ): Promise<void> {
    if (state.deleted) return;
    if (isToMany(relationship)) return this.#addSide(state, relationship, other);
    const old = await this.#objects.value(state, relationship.name);
    if (old === other.pointer) return;
    if (old) this.#objects.host.retain(old);
    if (relationship.inverse) await this.#prepare(old, relationship.inverse);
    await this.changes.replace(state, relationship.name, other.pointer);
    if (!old) return;
    if (relationship.inverse)
      await this.unlink(this.#objects.states.of(old), relationship.inverse, state);
    await this.#objects.host.release(old);
  }
  async unlink(
    state: ObjectState,
    relationship: RelationshipState,
    other: ObjectState,
  ): Promise<void> {
    if (state.deleted) return;
    if (isToMany(relationship)) return this.#removeSide(state, relationship, other);
    if ((await this.#objects.value(state, relationship.name)) === other.pointer)
      await this.changes.replace(state, relationship.name, 0);
  }
  #skips(state: ObjectState, relationship: RelationshipState): boolean {
    return (
      derivable(relationship) &&
      !state.context?.undoManager &&
      !state.values.has(relationship.name) &&
      !this.changes.observed.has(relationship.name)
    );
  }
  /** Reads the members on the other side before a change that reading would already show. */
  async #prepare(pointer: number, relationship: RelationshipState): Promise<void> {
    if (!pointer || !isToMany(relationship)) return;
    const state = this.#objects.states.of(pointer);
    if (!state.deleted && !this.#skips(state, relationship))
      await this.#objects.value(state, relationship.name);
  }
  async #addSide(
    state: ObjectState,
    relationship: RelationshipState,
    other: ObjectState,
  ): Promise<void> {
    if (this.#skips(state, relationship)) return this.#touch(state, relationship);
    await this.#objects.value(state, relationship.name);
    if (state.members.get(relationship.name)?.has(other.pointer)) return;
    await this.#insert(state, relationship, [other.pointer]);
  }
  async #removeSide(
    state: ObjectState,
    relationship: RelationshipState,
    other: ObjectState,
  ): Promise<void> {
    if (this.#skips(state, relationship)) return this.#touch(state, relationship);
    await this.#objects.value(state, relationship.name);
    if (state.members.get(relationship.name)?.has(other.pointer))
      await this.#remove(state, relationship, [other.pointer]);
  }
  /** Notes a change of members nobody has read. */
  async #touch(state: ObjectState, relationship: RelationshipState): Promise<void> {
    await this.#objects.fire(state);
    this.changes.mark(state, relationship.name);
  }
  async #insert(
    state: ObjectState,
    relationship: RelationshipState,
    added: readonly number[],
    index?: number,
  ): Promise<void> {
    const { host } = this.#objects,
      { name } = relationship,
      mutation = { kind: SetMutation.Union, objects: added };
    await this.changes.will(state, name, mutation);
    this.changes.capture(state, name);
    const list = host.items(state.values.get(name) ?? 0),
      members = state.members.get(name);
    list.splice(index ?? list.length, 0, ...added.map(host.retain));
    for (const pointer of added) members?.add(pointer);
    this.changes.mark(state, name);
    await this.changes.did(state, name, mutation);
  }
  async #remove(
    state: ObjectState,
    relationship: RelationshipState,
    removed: readonly number[],
  ): Promise<void> {
    const { host } = this.#objects,
      { name } = relationship,
      mutation = { kind: SetMutation.Minus, objects: removed };
    await this.changes.will(state, name, mutation);
    this.changes.capture(state, name);
    const list = host.items(state.values.get(name) ?? 0),
      gone = new Set(removed);
    const kept = list.filter((pointer) => !gone.has(pointer));
    list.splice(0, list.length, ...kept);
    for (const pointer of removed) state.members.get(name)?.delete(pointer);
    this.changes.mark(state, name);
    await this.changes.did(state, name, mutation);
    for (const pointer of removed) await host.release(pointer);
  }
  /** Adds members to a to-many relationship, at `index` when it is ordered. */
  async add(
    state: ObjectState,
    relationship: RelationshipState,
    pointers: readonly number[],
    index?: number,
  ): Promise<void> {
    await this.#objects.value(state, relationship.name);
    const members = state.members.get(relationship.name);
    const fresh = [...new Set(pointers)].filter((pointer) => !members?.has(pointer));
    if (!fresh.length) return;
    const others = fresh.map((pointer) => this.check(state, relationship, pointer));
    await this.#insert(state, relationship, fresh, index);
    if (relationship.inverse)
      for (const other of others) await this.link(other, relationship.inverse, state);
  }
  async remove(
    state: ObjectState,
    relationship: RelationshipState,
    pointers: readonly number[],
  ): Promise<void> {
    await this.#objects.value(state, relationship.name);
    const members = state.members.get(relationship.name);
    const present = [...new Set(pointers)].filter((pointer) => members?.has(pointer));
    if (!present.length) return;
    const others = present.map((pointer) => this.#objects.states.of(pointer));
    for (const other of others) this.#objects.host.retain(other.pointer);
    await this.#remove(state, relationship, present);
    for (const other of others) {
      if (relationship.inverse) await this.unlink(other, relationship.inverse, state);
      await this.#objects.host.release(other.pointer);
    }
  }
  /** Gives a to-many relationship exactly these members, in this order when it is ordered. */
  async replace(
    state: ObjectState,
    relationship: RelationshipState,
    pointers: readonly number[],
  ): Promise<void> {
    const { host } = this.#objects,
      wanted = new Set(pointers);
    const collection = await this.#objects.value(state, relationship.name);
    for (const pointer of wanted) this.check(state, relationship, pointer);
    await this.remove(
      state,
      relationship,
      host.items(collection).filter((pointer) => !wanted.has(pointer)),
    );
    await this.add(state, relationship, [...wanted]);
    if (relationship.ordered) await this.reorder(state, relationship, [...wanted]);
  }
  /** Lets go of the deleted objects a changed relationship leads to; true when there were any. */
  async forgetDeleted(state: ObjectState, relationship: RelationshipState): Promise<boolean> {
    const { host, states } = this.#objects,
      value = state.values.get(relationship.name);
    if (!value || (state.row && !state.changed.has(relationship.name))) return false;
    const targets = isToMany(relationship) ? host.items(value) : [value],
      deleted = targets.filter((pointer) => states.of(pointer).deleted);
    if (!deleted.length) return false;
    if (isToMany(relationship)) await this.remove(state, relationship, deleted);
    else await this.setToOne(state, relationship, 0);
    return true;
  }
  /** Puts the present members in another order. */
  async reorder(
    state: ObjectState,
    relationship: RelationshipState,
    order: readonly number[],
  ): Promise<void> {
    const { name } = relationship,
      list = this.#objects.host.items(await this.#objects.value(state, name));
    if (order.every((pointer, index) => list[index] === pointer)) return;
    await this.changes.will(state, name);
    this.changes.capture(state, name);
    list.splice(0, list.length, ...order);
    this.changes.mark(state, name);
    await this.changes.did(state, name);
  }
  /** Brings the other sides in line after the app changed a relationship's own storage. */
  async settle(state: ObjectState, key: string, old: readonly number[]): Promise<void> {
    const relationship = relationshipNamed(state.entity, key);
    if (!relationship) return;
    const { host, states } = this.#objects;
    const value = state.values.get(key) ?? 0,
      now = isToMany(relationship) ? host.items(value) : [value].filter(Boolean);
    const [before, after] = [new Set(old), new Set(now)];
    if (isToMany(relationship)) state.members.set(key, after);
    const { inverse } = relationship;
    if (!inverse) return;
    for (const pointer of before)
      if (!after.has(pointer)) await this.unlink(states.of(pointer), inverse, state);
    for (const pointer of after)
      if (!before.has(pointer))
        await this.link(this.check(state, relationship, pointer), inverse, state);
  }
}
