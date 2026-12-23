/** The parsed form behind the guest's model, entity and property objects. */
interface PropertyBase {
  pointer: number;
  name: string;
  optional: boolean;
  transient: boolean;
  indexed: boolean;
  spotlight: boolean;
  externalRecord: boolean;
  /** Retained guest objects, or 0. */
  userInfo: number;
  predicates: number;
  warnings: number;
  modifier: string | undefined;
  renaming: string | undefined;
  /** The entity that declares the property. */
  entity: EntityState | undefined;
}
export interface AttributeState extends PropertyBase {
  readonly kind: "attribute";
  type: number;
  valueClass: string | undefined;
  /** A retained guest object, or 0. */
  defaultValue: number;
  transformer: string | undefined;
  externalStorage: boolean;
}
export interface RelationshipState extends PropertyBase {
  readonly kind: "relationship";
  destination: EntityState | undefined;
  inverse: RelationshipState | undefined;
  minCount: number;
  maxCount: number;
  deleteRule: number;
  ordered: boolean;
}
export interface FetchedState extends PropertyBase {
  readonly kind: "fetched";
  /** A retained NSFetchRequest, or 0. */
  request: number;
}
export interface ExpressionState extends PropertyBase {
  readonly kind: "expression";
  /** A retained NSExpression, or 0. */
  expression: number;
  resultType: number;
}
export type PropertyState = AttributeState | RelationshipState | FetchedState | ExpressionState;

export interface EntityState {
  pointer: number;
  name: string;
  className: string;
  abstract: boolean;
  model: ModelState | undefined;
  superentity: EntityState | undefined;
  subentities: EntityState[];
  /** The properties the entity itself declares. */
  own: PropertyState[];
  userInfo: number;
  /** A retained array of arrays of property names, or 0. */
  compoundIndexes: number;
  modifier: string | undefined;
  renaming: string | undefined;
}
export interface ModelState {
  pointer: number;
  readonly entities: Map<string, EntityState>;
  readonly configurations: Map<string, EntityState[]>;
  /** Retained fetch requests by template name. */
  readonly templates: Map<string, number>;
  /** A retained NSSet, or 0. */
  identifiers: number;
  localization: number;
  /** A model in use cannot change any more. */
  frozen: boolean;
  /** The version hashes the compiled model came with, by entity name. */
  readonly hashes: Map<string, Uint8Array>;
}

const TO_ONE = 1;
export const isToMany = (relationship: RelationshipState): boolean =>
  relationship.maxCount !== TO_ONE;

export function newModel(): ModelState {
  return {
    pointer: 0,
    entities: new Map(),
    configurations: new Map(),
    templates: new Map(),
    identifiers: 0,
    localization: 0,
    frozen: false,
    hashes: new Map(),
  };
}
export function newEntity(name: string, className: string): EntityState {
  return {
    ...{ pointer: 0, name, className, abstract: false, model: undefined },
    ...{ superentity: undefined, subentities: [], own: [] },
    ...{ userInfo: 0, compoundIndexes: 0, modifier: undefined, renaming: undefined },
  };
}
const propertyBase = (name: string): PropertyBase => ({
  ...{ pointer: 0, name, optional: true, transient: false, indexed: false },
  ...{ spotlight: false, externalRecord: false, userInfo: 0, predicates: 0, warnings: 0 },
  ...{ modifier: undefined, renaming: undefined, entity: undefined },
});
export const newAttribute = (name = ""): AttributeState => ({
  ...propertyBase(name),
  ...{ kind: "attribute", type: 0, valueClass: undefined, defaultValue: 0 },
  ...{ transformer: undefined, externalStorage: false },
});
export const newRelationship = (name = ""): RelationshipState => ({
  ...propertyBase(name),
  ...{ kind: "relationship", destination: undefined, inverse: undefined },
  ...{ minCount: 0, maxCount: 0, deleteRule: 1, ordered: false },
});
export const newFetched = (name = ""): FetchedState => ({
  ...propertyBase(name),
  ...{ kind: "fetched", request: 0 },
});
export const newExpression = (name = ""): ExpressionState => ({
  ...propertyBase(name),
  ...{ kind: "expression", expression: 0, resultType: 0 },
});
