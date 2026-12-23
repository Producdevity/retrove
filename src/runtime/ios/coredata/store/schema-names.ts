import { AttributeType } from "../constants";
import type { RelationshipState } from "../model/state";

export const Reserved = {
  Prefix: "Z",
  Key: "Z_PK",
  Entity: "Z_ENT",
  Version: "Z_OPT",
  Keys: "Z_PRIMARYKEY",
  Metadata: "Z_METADATA",
} as const;
export const ORDER_PREFIX = "Z_FOK_";
/** The second column of a table that joins a relationship with itself. */
export const REFLEXIVE = "REFLEXIVE";

export const upper = (name: string): string => `${Reserved.Prefix}${name.toUpperCase()}`;

const TYPES: ReadonlyMap<number, string> = new Map([
  [AttributeType.Integer16, "INTEGER"],
  [AttributeType.Integer32, "INTEGER"],
  [AttributeType.Integer64, "INTEGER"],
  [AttributeType.Boolean, "INTEGER"],
  [AttributeType.Decimal, "DECIMAL"],
  [AttributeType.Double, "FLOAT"],
  [AttributeType.Float, "FLOAT"],
  [AttributeType.String, "VARCHAR"],
  [AttributeType.Date, "TIMESTAMP"],
  [AttributeType.Binary, "BLOB"],
  [AttributeType.Transformable, "BLOB"],
]);
export const columnType = (type: number): string => TYPES.get(type) ?? "BLOB";

interface Side {
  readonly relationship: RelationshipState;
  /** The number of the entity that declares the relationship. */
  readonly number: number;
}
export interface JoinNames {
  /** The likeliest table name first. */
  readonly tables: readonly string[];
  readonly source: string;
  readonly target: string;
  readonly order: string | undefined;
  readonly inverseOrder: string | undefined;
}
const named = (side: Side, name: string): string => `${side.number}${name.toUpperCase()}`;

/** Whether the first of two sides gives the join table its name. */
function leads(side: Side, other: Side): boolean {
  if (side.relationship.ordered !== other.relationship.ordered) return side.relationship.ordered;
  if (side.number !== other.number) return side.number < other.number;
  return side.relationship.name <= other.relationship.name;
}
/** The table and columns between a to-many relationship and its to-many inverse. */
export function joinNames(side: Side, inverse: Side): JoinNames {
  const own = named(side, side.relationship.name),
    back = named(inverse, inverse.relationship.name),
    prefix = `${Reserved.Prefix}_`;
  if (side.relationship === inverse.relationship)
    return {
      ...{ tables: [`${prefix}${own}`], source: `${prefix}${own}`, target: REFLEXIVE },
      order: side.relationship.ordered ? `FOK_${REFLEXIVE}` : undefined,
      inverseOrder: undefined,
    };
  const tables = [`${prefix}${own}`, `${prefix}${back}`],
    target = named(inverse, side.relationship.name),
    source = named(side, inverse.relationship.name);
  return {
    tables: leads(side, inverse) ? tables : tables.reverse(),
    ...{ source: `${prefix}${source}`, target: `${prefix}${target}` },
    order: side.relationship.ordered ? `${ORDER_PREFIX}${target}` : undefined,
    inverseOrder: inverse.relationship.ordered ? `${ORDER_PREFIX}${source}` : undefined,
  };
}
