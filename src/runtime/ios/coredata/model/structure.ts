import { isToMany, type AttributeState, type EntityState, type ModelState } from "./state";
import type { PropertyState, RelationshipState } from "./state";

const flattened = new WeakMap<EntityState, ReadonlyMap<string, PropertyState>>();

/** Forgets what was derived from an entity's properties, after it or an ancestor changed. */
export function propertiesChanged(entity: EntityState): void {
  flattened.delete(entity);
  for (const child of entity.subentities) propertiesChanged(child);
}
/** Every property of an entity by name, those of its ancestors first. */
export function propertiesOf(entity: EntityState): ReadonlyMap<string, PropertyState> {
  const known = flattened.get(entity);
  if (known) return known;
  const all = new Map(entity.superentity ? propertiesOf(entity.superentity) : []);
  for (const property of entity.own) all.set(property.name, property);
  flattened.set(entity, all);
  return all;
}
export const isAttribute = (property: PropertyState): property is AttributeState =>
  property.kind === "attribute";
export const isRelationship = (property: PropertyState): property is RelationshipState =>
  property.kind === "relationship";
export const attributesOf = (entity: EntityState): AttributeState[] =>
  [...propertiesOf(entity).values()].filter(isAttribute);
export const relationshipsOf = (entity: EntityState): RelationshipState[] =>
  [...propertiesOf(entity).values()].filter(isRelationship);
/** What a store keeps of an entity. */
export const storedAttributes = (entity: EntityState): AttributeState[] =>
  attributesOf(entity).filter((attribute) => !attribute.transient);
export const storedRelationships = (entity: EntityState): RelationshipState[] =>
  relationshipsOf(entity).filter((relationship) => !relationship.transient);
export const storedToOnes = (entity: EntityState): RelationshipState[] =>
  storedRelationships(entity).filter((relationship) => !isToMany(relationship));
export const storedToManys = (entity: EntityState): RelationshipState[] =>
  storedRelationships(entity).filter(isToMany);

export function relationshipNamed(
  entity: EntityState,
  name: string,
): RelationshipState | undefined {
  const property = propertiesOf(entity).get(name);
  return property && isRelationship(property) ? property : undefined;
}
export function rootOf(entity: EntityState): EntityState {
  let root = entity;
  while (root.superentity) root = root.superentity;
  return root;
}
export function isKindOf(entity: EntityState, ancestor: EntityState): boolean {
  for (let at: EntityState | undefined = entity; at; at = at.superentity)
    if (at === ancestor || at.name === ancestor.name) return true;
  return false;
}
/** The entity and everything below it, parents before children and siblings by name. */
export function* familyOf(entity: EntityState): Generator<EntityState> {
  yield entity;
  for (const child of [...entity.subentities].sort(compareNames)) yield* familyOf(child);
}
export const compareNames = (left: { name: string }, right: { name: string }): number =>
  left.name < right.name ? -1 : Number(left.name > right.name);

/** The top entities of a model or of one of its configurations, in name order. */
export function rootsOf(model: ModelState, configuration?: string): EntityState[] {
  return [...new Set(entitiesOf(model, configuration).map((entity) => rootOf(entity)))].sort(
    compareNames,
  );
}
export function entitiesOf(model: ModelState, configuration?: string): EntityState[] {
  const named = configuration === undefined ? undefined : model.configurations.get(configuration);
  return named ?? [...model.entities.values()];
}
/** The name a property or an entity had in the model a store came from. */
export const formerName = (item: { name: string; renaming: string | undefined }): string =>
  item.renaming || item.name;
