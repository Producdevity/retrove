import { CdClass } from "../constants";
import { Table, type CdHost } from "../host";
import { NO_REQUEST, type RequestState } from "../fetch/request-state";
import type { EntityState, ModelState, PropertyState } from "./state";

const PROPERTY_CLASSES: Readonly<Record<PropertyState["kind"], string>> = {
  attribute: CdClass.Attribute,
  relationship: CdClass.Relationship,
  fetched: CdClass.FetchedProperty,
  expression: CdClass.ExpressionProperty,
};

/** The guest objects of models, entities, properties and fetch requests, and what they stand for. */
export class ModelObjects {
  readonly models = new Table<ModelState>(CdClass.Model);
  readonly entities = new Table<EntityState>(CdClass.Entity);
  readonly properties = new Table<PropertyState>(CdClass.Property);
  readonly requests = new Table<RequestState>(CdClass.FetchRequest);
  constructor(readonly host: CdHost) {}

  /** The guest object of a state, created on first use and owned by the state's holder. */
  model(state: ModelState): number {
    return this.#pointer(state, CdClass.Model, this.models);
  }
  entity(state: EntityState): number {
    return this.#pointer(state, CdClass.Entity, this.entities);
  }
  property(state: PropertyState): number {
    return this.#pointer(state, PROPERTY_CLASSES[state.kind], this.properties);
  }
  #pointer<State extends { pointer: number }>(
    state: State,
    className: string,
    table: { set(self: number, state: State): State },
  ): number {
    if (!state.pointer) {
      state.pointer = this.host.alloc(className);
      table.set(state.pointer, state);
    }
    return state.pointer;
  }
  /** A new autoreleased fetch request. */
  request(state: Partial<RequestState>): number {
    const pointer = this.host.make(CdClass.FetchRequest);
    this.requests.set(pointer, { ...NO_REQUEST, ...state });
    return pointer;
  }
}
