import { isToMany, type PropertyState } from "../model/state";
import { propertiesOf } from "../model/structure";
import { ObjectId, sameCell, type Cell } from "../store/cells";
import type { Objects } from "./objects";
import type { ObjectState } from "./state";

/** NSNull stands for nil in the dictionaries that describe an object. */
export async function orNull(objects: Objects, value: number): Promise<number> {
  const { host } = objects;
  return value || host.object(host.classNamed("NSNull"), "null");
}
/** The cell of an attribute or to-one relationship as it is now. */
export async function presentCell(
  objects: Objects,
  state: ObjectState,
  property: PropertyState,
): Promise<Cell> {
  const { name } = property;
  if (!state.values.has(name) && state.row) return state.row.cells.get(name) ?? null;
  const value = await objects.value(state, name);
  if (property.kind === "attribute") return objects.codec.cell(property, value);
  return value ? objects.states.of(value).id.current : null;
}
/** Whether a property now differs from what the store has. */
export async function differs(
  objects: Objects,
  state: ObjectState,
  property: PropertyState,
): Promise<boolean> {
  if (!state.row) return true;
  if (property.kind === "relationship" && isToMany(property)) return true;
  const saved = state.row.cells.get(property.name) ?? null;
  return !sameCell(saved, await presentCell(objects, state, property));
}
/** The persistent properties that hold unsaved changes. */
export async function changedProperties(
  objects: Objects,
  state: ObjectState,
): Promise<PropertyState[]> {
  const found: PropertyState[] = [];
  for (const key of state.changed) {
    const property = objects.property(state, key);
    if (property && !property.transient && (await differs(objects, state, property)))
      found.push(property);
  }
  return found;
}
/** The last saved value of a property, or 0. */
export async function committedValue(
  objects: Objects,
  state: ObjectState,
  property: PropertyState,
): Promise<number> {
  const { host } = objects,
    { context, row } = state;
  if (!context || !row) return 0;
  if (property.kind === "relationship" && isToMany(property)) {
    await objects.value(state, property.name);
    const members = (state.stored.get(property.name) ?? []).map(
      (id) => objects.object(context, id).pointer,
    );
    if (!property.ordered) return host.set(members);
    return host.object(host.classNamed("NSOrderedSet"), "orderedSetWithArray:", [
      host.array(members),
    ]);
  }
  const cell = row.cells.get(property.name) ?? null;
  if (cell instanceof ObjectId) return objects.object(context, cell).pointer;
  return property.kind === "attribute" ? objects.codec.guest(property, cell) : 0;
}
/** A dictionary of property values, with NSNull for nil. */
export async function valueDictionary(
  objects: Objects,
  properties: Iterable<PropertyState>,
  value: (property: PropertyState) => number | Promise<number>,
): Promise<number> {
  const pairs: [string, number][] = [];
  for (const property of properties)
    pairs.push([property.name, await orNull(objects, await value(property))]);
  return objects.host.dictionary(pairs);
}
export const persistent = (state: ObjectState): PropertyState[] =>
  [...propertiesOf(state.entity).values()].filter(
    (property) =>
      !property.transient && (property.kind === "attribute" || property.kind === "relationship"),
  );
