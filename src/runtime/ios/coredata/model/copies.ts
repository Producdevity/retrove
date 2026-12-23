import { invalid, type CdHost } from "../host";
import { computedEntityHash, sameHash } from "./hashes";
import { compareNames, relationshipNamed } from "./structure";
import {
  newModel,
  type EntityState,
  type ModelState,
  type PropertyState,
  type RelationshipState,
} from "./state";

/** Replaces a retained object, keeping the new one first in case they are the same. */
export async function replaceHeld<Name extends string>(
  host: CdHost,
  state: Record<Name, number>,
  name: Name,
  value: number,
): Promise<void> {
  const old = state[name];
  state[name] = value ? host.retain(value) : 0;
  if (old) await host.release(old);
}
/** The guest objects a property keeps alive. */
export function heldBy(property: PropertyState): number[] {
  const own =
    property.kind === "attribute"
      ? property.defaultValue
      : property.kind === "fetched"
        ? property.request
        : property.kind === "expression"
          ? property.expression
          : 0;
  return [property.userInfo, property.predicates, property.warnings, own].filter(Boolean);
}
export function copyProperty(host: CdHost, property: PropertyState): PropertyState {
  for (const pointer of heldBy(property)) host.retain(pointer);
  return { ...property, pointer: 0, entity: undefined };
}
/** Points relationships at the entities and inverses of their own model. */
export function linkRelationships(entities: Iterable<EntityState>): void {
  const all = [...entities],
    named = new Map(all.map((entity) => [entity.name, entity]));
  const relationships = all.flatMap((entity) =>
    entity.own.filter(
      (property): property is RelationshipState => property.kind === "relationship",
    ),
  );
  for (const relationship of relationships)
    if (relationship.destination)
      relationship.destination =
        named.get(relationship.destination.name) ?? relationship.destination;
  for (const relationship of relationships) {
    const { destination, inverse } = relationship;
    if (destination && inverse)
      relationship.inverse = relationshipNamed(destination, inverse.name) ?? inverse;
  }
}
/** Copies entities with their properties, and links the copies to one another. */
export function copyEntities(
  host: CdHost,
  entities: readonly EntityState[],
): Map<EntityState, EntityState> {
  const copies = new Map<EntityState, EntityState>();
  for (const entity of entities) {
    for (const pointer of [entity.userInfo, entity.compoundIndexes]) host.retain(pointer);
    const copy: EntityState = { ...entity, pointer: 0, model: undefined, own: [] };
    copy.own = entity.own.map((property) => ({ ...copyProperty(host, property), entity: copy }));
    copies.set(entity, copy);
  }
  for (const copy of copies.values()) {
    copy.superentity = copy.superentity && copies.get(copy.superentity);
    copy.subentities = copy.subentities.flatMap((child) => copies.get(child) ?? []);
  }
  linkRelationships(copies.values());
  return copies;
}
/** One new model with copies of everything in `models`, whose equal names must mean equal entities. */
export function mergeModels(host: CdHost, models: readonly ModelState[]): ModelState {
  const merged = newModel();
  const chosen = new Map<string, EntityState>();
  for (const model of models)
    for (const entity of model.entities.values()) {
      const known = chosen.get(entity.name);
      if (known && !sameHash(computedEntityHash(known), computedEntityHash(entity)))
        throw invalid(`Can't merge models with two different entities named '${entity.name}'`);
      if (!known) chosen.set(entity.name, entity);
    }
  const copies = copyEntities(host, [...chosen.values()].sort(compareNames));
  for (const copy of copies.values()) {
    copy.model = merged;
    merged.entities.set(copy.name, copy);
  }
  const identifiers: number[] = [];
  for (const model of models) {
    for (const [name, hash] of model.hashes) merged.hashes.set(name, hash);
    for (const [name, request] of model.templates)
      if (!merged.templates.has(name)) merged.templates.set(name, host.retain(request));
    for (const [name, entities] of model.configurations) {
      const members = entities.flatMap((entity) => merged.entities.get(entity.name) ?? []);
      const known = merged.configurations.get(name) ?? [];
      merged.configurations.set(name, [...new Set([...known, ...members])]);
    }
    if (model.identifiers) identifiers.push(...host.items(model.identifiers));
    if (!merged.localization) merged.localization = host.retain(model.localization);
  }
  merged.identifiers = host.retain(host.set([...new Set(identifiers)]));
  return merged;
}
