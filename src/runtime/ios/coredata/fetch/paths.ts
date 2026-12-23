import {
  isToMany,
  type AttributeState,
  type EntityState,
  type PropertyState,
  type RelationshipState,
} from "../model/state";
import { propertiesOf } from "../model/structure";

const SELF = "self";
const OBJECT_ID = "objectID";
const COUNT = "@count";

/** What a key path leads to: an attribute, the objects themselves, or how many there are. */
export interface KeyPath {
  readonly steps: readonly RelationshipState[];
  readonly attribute: AttributeState | undefined;
  readonly counted: boolean;
}
/** A key the model has nothing for. */
export interface MissingKey {
  readonly missing: string;
}
/** Follows a key path through the model; undefined for one only key-value coding understands. */
export function followPath(entity: EntityState, path: string): KeyPath | MissingKey | undefined {
  const steps: RelationshipState[] = [];
  let at: EntityState | undefined = entity;
  const keys = path.split(".").filter((key) => key.toLowerCase() !== SELF);
  for (const [index, key] of keys.entries()) {
    const last = index === keys.length - 1;
    if (key === OBJECT_ID && last) break;
    if (key === COUNT && last) {
      const ending = steps.at(-1);
      const single = steps.filter(isToMany).length === 1;
      return ending && isToMany(ending) && single
        ? { steps, attribute: undefined, counted: true }
        : undefined;
    }
    if (key.startsWith("@") || key === "entity") return undefined;
    const property: PropertyState | undefined = at && propertiesOf(at).get(key);
    if (!property || property.transient) return { missing: key };
    if (property.kind === "attribute")
      return last ? { steps, attribute: property, counted: false } : undefined;
    if (property.kind !== "relationship") return undefined;
    steps.push(property);
    at = property.destination;
  }
  return { steps, attribute: undefined, counted: false };
}
