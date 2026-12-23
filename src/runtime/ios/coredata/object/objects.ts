import { CdClass } from "../constants";
import { address, Table, type CdHost } from "../host";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import type { ModelObjects } from "../model/objects";
import { isAttribute, propertiesOf } from "../model/structure";
import { isToMany } from "../model/state";
import type {
  AttributeState,
  EntityState,
  FetchedState,
  PropertyState,
  RelationshipState,
} from "../model/state";
import { ObjectId, type Row } from "../store/cells";
import type { StoreObjects } from "../store/coordinator";
import type { ObjectClasses } from "./classes";
import { sourceOf } from "../context/source";
import { newObject, type ContextState, type ObjectState } from "./state";
import { ValueCodec } from "./values";

export const FaultingClass = {
  Set: "_NSFaultingMutableSet",
  OrderedSet: "_NSFaultingMutableOrderedSet",
} as const;

export type Maybe<Value> = Value | Promise<Value>;
/** Goes on at once with a value that is there, or when it arrives. */
export const whenReady = <Value, Result>(
  value: Maybe<Value>,
  use: (value: Value) => Maybe<Result>,
): Maybe<Result> => (value instanceof Promise ? value.then(use) : use(value));

/** Every managed object: its registration, its faults and the values behind its properties. */
export class Objects {
  readonly host: CdHost;
  readonly states = new Table<ObjectState>(CdClass.Object);
  readonly codec: ValueCodec;
  /** Runs the request of a fetched property; the fetching code installs it. */
  fetchedValue: (state: ObjectState, property: FetchedState) => Promise<number> = () =>
    Promise.resolve(0);
  constructor(
    readonly models: ModelObjects,
    readonly stores: StoreObjects,
    readonly classes: ObjectClasses,
    readonly readFile: (path: string) => Promise<Uint8Array | undefined>,
  ) {
    this.host = models.host;
    this.codec = new ValueCodec(this.host);
  }
  property(state: ObjectState, key: string): PropertyState | undefined {
    return propertiesOf(state.entity).get(key);
  }
  /** The context's object for a record; a new fault, owned by nobody yet, when it has none. */
  object(context: ContextState, id: ObjectId): ObjectState {
    const known = context.objects.get(id.current.identity);
    if (known) return known;
    const { current } = id;
    const pointer = this.host.core.ownership.alloc(this.classes.of(current.entity));
    const state = this.states.set(pointer, newObject(pointer, current.entity, current));
    state.fault = true;
    this.host.autorelease(pointer);
    this.register(context, state);
    return state;
  }
  register(context: ContextState, state: ObjectState): void {
    state.context = context;
    context.objects.set(state.id.identity, state);
    if (context.retains) this.host.retain(state.pointer);
  }
  /** Calls a method Core Data's own class leaves empty, if the app's class has one. */
  hook(state: ObjectState, selector: string, args: number[] = []): Maybe<void> {
    const { host } = this,
      implementation = host.lookup(host.classOf(state.pointer), selector);
    if (typeof implementation !== "number") return undefined;
    return host.send(state.pointer, selector, args).then(() => undefined);
  }
  /** A record as the context's store or parent has it now. */
  record(context: ContextState, id: ObjectId): Maybe<Row | undefined> {
    return sourceOf(this, context).row(id.current);
  }
  /** Drops a value, to be read from the record again. */
  async forget(state: ObjectState, key: string): Promise<void> {
    const value = state.values.get(key);
    state.values.delete(key);
    state.members.delete(key);
    state.stored.delete(key);
    state.changed.delete(key);
    if (value) await this.host.release(value);
  }
  /** Reads the record of a fault. */
  fire(state: ObjectState): Maybe<void> {
    if (!state.fault || !state.context) return undefined;
    return whenReady(this.record(state.context, state.id), (row) => {
      if (!state.fault) return undefined;
      if (!row)
        throw new GuestRaise(
          ExceptionName.ObjectInaccessible,
          `CoreData could not fulfill a fault for '${address(state.pointer)} <${this.stores.uri(state.id)}>'`,
        );
      state.row = row;
      state.fault = false;
      return this.hook(state, "awakeFromFetch");
    });
  }
  /** The value of a modelled property, which the object keeps. */
  value(state: ObjectState, key: string): Maybe<number> {
    const known = state.values.get(key);
    if (known !== undefined) return known;
    return whenReady(this.fire(state), () => {
      const property = this.property(state, key);
      return property ? this.#materialize(state, property) : 0;
    });
  }
  #materialize(state: ObjectState, property: PropertyState): Maybe<number> {
    const known = state.values.get(property.name);
    if (known !== undefined) return known;
    if (property.kind === "relationship" && isToMany(property))
      return this.#members(state, property);
    if (property.kind === "fetched")
      return this.fetchedValue(state, property).then((value) =>
        this.#keep(state, property.name, value),
      );
    const cell = state.row?.cells.get(property.name) ?? null;
    if (isAttribute(property)) return this.#attribute(state, property);
    const target = cell instanceof ObjectId && state.context;
    return target ? this.#keep(state, property.name, this.object(target, cell).pointer) : 0;
  }
  #attribute(state: ObjectState, attribute: AttributeState): Maybe<number> {
    const cell = state.row?.cells.get(attribute.name) ?? null;
    if (cell === null) return 0;
    const external = state.context && sourceOf(this, state.context).external?.(state.id.current);
    return whenReady(this.codec.guest(attribute, cell, external), (value) =>
      this.#keep(state, attribute.name, value),
    );
  }
  #keep(state: ObjectState, key: string, value: number): number {
    const known = state.values.get(key);
    if (known !== undefined) return known;
    state.values.set(key, value ? this.host.retain(value) : 0);
    return value;
  }
  #members(state: ObjectState, relationship: RelationshipState): Maybe<number> {
    const { context } = state;
    if (!context) return this.fill(state, relationship, []);
    if (!state.row)
      return this.fill(state, relationship, this.#adjusted(state, context, relationship, []));
    const related = sourceOf(this, context).related(state.id.current, relationship);
    return whenReady(related, (ids) => {
      const known = state.values.get(relationship.name);
      if (known !== undefined) return known;
      state.stored.set(relationship.name, ids);
      return this.fill(state, relationship, this.#adjusted(state, context, relationship, ids));
    });
  }
  /** What the store lists, less the objects that have moved since and with those that joined. */
  #adjusted(
    state: ObjectState,
    context: ContextState,
    relationship: RelationshipState,
    ids: readonly ObjectId[],
  ): number[] {
    const { inverse } = relationship;
    const members = new Set(ids.map((id) => this.object(context, id).pointer));
    for (const gone of [...context.deleted, ...context.doomed]) members.delete(gone.pointer);
    if (!inverse || isToMany(inverse)) return [...members];
    for (const changed of [...context.updated, ...context.inserted]) {
      if (!changed.changed.has(inverse.name)) continue;
      if (this.property(changed, inverse.name) !== inverse) continue;
      if (changed.values.get(inverse.name) === state.pointer) members.add(changed.pointer);
      else members.delete(changed.pointer);
    }
    return [...members];
  }
  /** Makes the live collection of a to-many relationship. */
  fill(state: ObjectState, relationship: RelationshipState, members: readonly number[]): number {
    const { host } = this;
    const collection = host.alloc(
      relationship.ordered ? FaultingClass.OrderedSet : FaultingClass.Set,
    );
    host.items(collection).push(...members.map(host.retain));
    state.values.set(relationship.name, collection);
    state.members.set(relationship.name, new Set(members));
    return collection;
  }
  /** Gives up everything an object holds. */
  async empty(state: ObjectState): Promise<void> {
    const { host } = this;
    const held = [state.values, state.event, state.announced]
      .flatMap((values) => [...values.values()].flat())
      .filter(Boolean);
    state.values.clear();
    state.members.clear();
    state.stored.clear();
    state.event.clear();
    state.announced.clear();
    state.changed.clear();
    state.pending.clear();
    for (const pointer of held) await host.release(pointer);
  }
  async turnIntoFault(state: ObjectState): Promise<void> {
    if (state.fault) return;
    await this.hook(state, "willTurnIntoFault");
    await this.empty(state);
    state.row = undefined;
    state.fault = true;
    await this.hook(state, "didTurnIntoFault");
  }
  /** Ends an object's tie to its context; what it holds goes too unless it may come back. */
  async detach(state: ObjectState, emptied = true): Promise<void> {
    const { context } = state;
    if (!context) return;
    if (context.objects.get(state.id.identity) === state) context.objects.delete(state.id.identity);
    if (emptied) await this.turnIntoFault(state);
    state.context = undefined;
    if (context.retains) await this.host.release(state.pointer);
  }
  entityOf(pointer: number): EntityState | undefined {
    return this.states.find(pointer)?.entity;
  }
}
