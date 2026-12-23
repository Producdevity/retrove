import { AttributeType, ErrorCode } from "../constants";
import { CoreDataError } from "../errors";
import { entityHash, sameHash } from "../model/hashes";
import { isToMany } from "../model/state";
import type {
  AttributeState,
  EntityState,
  ModelState,
  PropertyState,
  RelationshipState,
} from "../model/state";
import { entitiesOf, formerName, propertiesOf } from "../model/structure";

/** NSEntityMappingType. */
export const MappingType = { Add: 2, Remove: 3, Copy: 4, Transform: 5 } as const;
export interface EntityMapping {
  readonly type: number;
  readonly source: EntityState | undefined;
  readonly destination: EntityState | undefined;
}
/** How the records of one model become those of another. */
export interface InferredMapping {
  readonly source: ModelState;
  readonly destination: ModelState;
  readonly entities: readonly EntityMapping[];
}
const refused = (reason: string, entity: EntityState, property: PropertyState): CoreDataError =>
  new CoreDataError(
    ErrorCode.InferredMapping,
    `${reason} (entity=${entity.name}, ${property.kind}=${property.name})`,
  );

function checkAttribute(
  entity: EntityState,
  attribute: AttributeState,
  former: PropertyState | undefined,
): void {
  const needed = !attribute.optional && !attribute.defaultValue;
  if (needed && (!former || former.optional))
    throw refused(
      "Validation error missing attribute values on mandatory destination attribute",
      entity,
      attribute,
    );
  if (!former) return;
  if (former.kind !== "attribute") throw refused("Property kinds differ", entity, attribute);
  if (former.type !== attribute.type && former.type !== AttributeType.Undefined)
    throw refused("Source and destination attribute types are incompatible", entity, attribute);
}
function checkRelationship(
  entity: EntityState,
  relationship: RelationshipState,
  former: PropertyState | undefined,
): void {
  if (!former) return;
  if (former.kind !== "relationship") throw refused("Property kinds differ", entity, relationship);
  if (isToMany(former) && !isToMany(relationship))
    throw refused("A to-many relationship cannot become a to-one one", entity, relationship);
}
/** The property an earlier version of an entity has for this one. */
export function formerProperty(
  source: EntityState,
  property: PropertyState,
): PropertyState | undefined {
  const former = propertiesOf(source).get(formerName(property));
  return former?.transient ? undefined : former;
}
/** Works out the changes between two models, or says which one it takes more than that for. */
export function inferMapping(source: ModelState, destination: ModelState): InferredMapping {
  const used = new Set<EntityState>(),
    entities: EntityMapping[] = [];
  for (const entity of entitiesOf(destination)) {
    const former = source.entities.get(formerName(entity));
    if (!former) {
      entities.push({ type: MappingType.Add, source: undefined, destination: entity });
      continue;
    }
    used.add(former);
    for (const property of propertiesOf(entity).values()) {
      if (property.transient) continue;
      const before = formerProperty(former, property);
      if (property.kind === "attribute") checkAttribute(entity, property, before);
      else if (property.kind === "relationship") checkRelationship(entity, property, before);
    }
    const same = sameHash(entityHash(former), entityHash(entity));
    const type = same ? MappingType.Copy : MappingType.Transform;
    entities.push({ type, source: former, destination: entity });
  }
  for (const entity of entitiesOf(source))
    if (!used.has(entity))
      entities.push({ type: MappingType.Remove, source: entity, destination: undefined });
  return { source, destination, entities };
}
