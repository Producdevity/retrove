import { sha256 } from "../../../../../web/vendor/noble-hashes/sha2.js";
import { formerName, propertiesOf } from "./structure";
import type { EntityState, ModelState, PropertyState } from "./state";

const MAGIC = new TextEncoder().encode("RETROVE1");
const HASH_BYTES = 32;

/**
 * The parts of a property that decide whether a store fits it. Apple's own hash is not public, so
 * these hashes carry a mark that tells them from the ones a real iOS store holds.
 */
function propertyParts(property: PropertyState): readonly unknown[] {
  const shared = [
    property.kind,
    property.name,
    property.optional,
    property.transient,
    property.modifier ?? "",
  ];
  switch (property.kind) {
    case "attribute":
      return [...shared, property.type, property.externalStorage];
    case "relationship":
      return [
        ...shared,
        property.destination?.name ?? "",
        property.inverse?.name ?? "",
        property.minCount,
        property.maxCount,
        property.deleteRule,
        property.ordered,
      ];
    default:
      return shared;
  }
}
function digest(parts: readonly unknown[]): Uint8Array {
  const full = sha256
    .create()
    .update(new TextEncoder().encode(JSON.stringify(parts)))
    .digest();
  const hash = new Uint8Array(HASH_BYTES);
  hash.set(MAGIC);
  hash.set(full.subarray(0, HASH_BYTES - MAGIC.length), MAGIC.length);
  return hash;
}
export const propertyHash = (property: PropertyState): Uint8Array =>
  digest(propertyParts(property));

export function computedEntityHash(entity: EntityState): Uint8Array {
  const properties = [...propertiesOf(entity).values()]
    .filter((property) => property.kind !== "fetched")
    .map(propertyParts)
    .sort((left, right) => (JSON.stringify(left) < JSON.stringify(right) ? -1 : 1));
  return digest([
    entity.name,
    entity.abstract,
    entity.superentity?.name ?? "",
    entity.modifier ?? "",
    properties,
  ]);
}
/** The hash a compiled model came with, or one computed from the entity. */
export const entityHash = (entity: EntityState): Uint8Array =>
  entity.model?.hashes.get(entity.name) ?? computedEntityHash(entity);
export const isOwnHash = (hash: Uint8Array): boolean =>
  MAGIC.every((byte, index) => hash[index] === byte);
export const sameHash = (left: Uint8Array, right: Uint8Array): boolean =>
  left.length === right.length && left.every((byte, index) => right[index] === byte);

/** Whether an entity fits a stored hash; undefined when the two hashes cannot be compared. */
export function fitsHash(entity: EntityState, stored: Uint8Array): boolean | undefined {
  if (isOwnHash(stored)) return sameHash(computedEntityHash(entity), stored);
  const known = entity.model?.hashes.get(entity.name);
  return known && !isOwnHash(known) ? sameHash(known, stored) : undefined;
}
export type ModelFit = "same" | "different" | "unknown";
/** Whether a store with these hashes was written with these entities. */
export function modelFit(
  entities: readonly EntityState[],
  stored: ReadonlyMap<string, Uint8Array>,
): ModelFit {
  if (entities.length !== stored.size) return "different";
  let fit: ModelFit = "same";
  for (const entity of entities) {
    const hash = stored.get(entity.name);
    if (!hash) return "different";
    const same = fitsHash(entity, hash);
    if (same === false) return "different";
    if (same === undefined) fit = "unknown";
  }
  return fit;
}
export const hashesOf = (entities: readonly EntityState[]): Map<string, Uint8Array> =>
  new Map(entities.map((entity) => [entity.name, entityHash(entity)]));
/** The entity an earlier model calls by this one's renaming identifier. */
export const earlierEntity = (model: ModelState, entity: EntityState): EntityState | undefined =>
  model.entities.get(formerName(entity));
