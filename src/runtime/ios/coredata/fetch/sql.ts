import { AttributeType } from "../constants";
import { invalid } from "../host";
import { isToMany, type EntityState, type RelationshipState } from "../model/state";
import type { Expression, Operand } from "../../foundation/predicates/nodes";
import type { SqlValue } from "../store/database";
import { ALIAS } from "../store/records";
import type { EntityTable, Schema } from "../store/schema";
import { Reserved } from "../store/schema-names";
import { constant, every, negated, some, type Fragment } from "./fragments";
import { followPath, type KeyPath } from "./paths";

/** Records a condition is about, under an alias, with the records their to-one paths reach. */
export interface Source {
  readonly alias: string;
  readonly entity: EntityState;
  readonly joins: string[];
  readonly reached: Map<string, string>;
}
/** The object a predicate is asked about, and those its SUBQUERY variables name. */
export interface SqlScope {
  readonly self: Source;
  readonly variables: ReadonlyMap<string, Source>;
}
/** Something with a value in every record. */
export interface Column {
  readonly sql: string;
  readonly values: readonly SqlValue[];
  /** The attribute type, or none for a record's key. */
  readonly type: number | undefined;
  /** What the key belongs to. */
  readonly entity: EntityState;
}
export interface Members {
  readonly source: Source;
  /** The alias of the records whose members they are. */
  readonly owner: string;
  /** `FROM … WHERE …` with the condition that ties the members to their owner. */
  readonly select: (what: string, condition: Fragment) => Fragment;
}
export const newSource = (alias: string, entity: EntityState): Source => ({
  ...{ alias, entity, joins: [], reached: new Map() },
});

/** Finds the columns behind the operands of a predicate, joining the tables they are in. */
export class SqlPaths {
  #aliases = 0;
  constructor(
    readonly schema: Schema,
    /** Whether to do as Core Data's SQLite store does, where an unknown key is an error. */
    private readonly strict: boolean,
  ) {}
  root(entity: EntityState): SqlScope {
    return { self: newSource(ALIAS, entity), variables: new Map() };
  }
  path(entity: EntityState, path: string): KeyPath | undefined {
    const found = followPath(entity, path);
    if (!found || !("missing" in found)) return found;
    if (!this.strict) return undefined;
    const { number } = this.#table(entity);
    throw invalid(`keypath ${path} not found in entity <NSSQLEntity ${entity.name} id=${number}>`);
  }
  #table(entity: EntityState): EntityTable {
    return this.schema.of(entity);
  }
  /** The records an operand's path starts from, and the path. */
  origin(operand: Operand, scope: SqlScope): { source: Source; path: KeyPath } | undefined {
    const source = this.#start(operand.kind === "path" ? operand.target : operand, scope);
    if (!source) return undefined;
    const path = this.path(source.entity, operand.kind === "path" ? operand.path : "self");
    return path && { source, path };
  }
  #start(operand: Operand | undefined, scope: SqlScope): Source | undefined {
    if (!operand || operand.kind === "self") return scope.self;
    return operand.kind === "variable" ? scope.variables.get(operand.name) : undefined;
  }
  /** The alias of the records that to-one relationships lead to. */
  reach(source: Source, steps: readonly RelationshipState[]): string | undefined {
    let { alias, entity } = source,
      key = "";
    for (const step of steps) {
      const column = this.#table(entity).toOnes.get(step.name)?.column;
      if (!column || !step.destination) return undefined;
      key += `.${step.name}`;
      const known = source.reached.get(key),
        next = known ?? `t${++this.#aliases}`;
      entity = step.destination;
      if (!known) {
        source.reached.set(key, next);
        source.joins.push(
          `LEFT JOIN ${this.#table(entity).table} ${next} ON ${next}.${Reserved.Key} = ${alias}.${column}`,
        );
      }
      alias = next;
    }
    return alias;
  }
  /** The column at the end of a path without to-many relationships. */
  column(source: Source, { steps, attribute, counted }: KeyPath): Column | undefined {
    const last = steps.at(-1);
    if (counted || !attribute) {
      if (!last) return { ...this.#key(source.alias, source.entity) };
      const before = steps.slice(0, -1),
        entity = before.at(-1)?.destination ?? source.entity;
      if (counted) {
        const members = this.members(source, before, last);
        return members && this.counted(members, constant(true), entity);
      }
      if (steps.some(isToMany)) return undefined;
      const alias = this.reach(source, before),
        name = this.#table(entity).toOnes.get(last.name)?.column;
      if (!alias || !name || !last.destination) return undefined;
      return { sql: `${alias}.${name}`, values: [], type: undefined, entity: last.destination };
    }
    if (steps.some(isToMany)) return undefined;
    const alias = this.reach(source, steps),
      entity = last?.destination ?? source.entity;
    const name = this.#table(entity).attributes.get(attribute.name)?.column;
    if (!alias || !name || attribute.externalStorage) return undefined;
    return { sql: `${alias}.${name}`, values: [], type: attribute.type, entity };
  }
  /**
   * How many members meet a condition. Without an owner to have any, Core Data's SQLite store
   * counts none, but a predicate it evaluates itself, as for its other stores, gets nil.
   */
  counted({ owner, select }: Members, condition: Fragment, entity: EntityState): Column {
    const { sql, values } = select("COUNT(*)", condition);
    return {
      sql:
        this.strict || owner === ALIAS
          ? sql
          : `CASE WHEN ${owner}.${Reserved.Key} IS NOT NULL THEN ${sql} END`,
      ...{ values, type: AttributeType.Integer64, entity },
    };
  }
  #key(alias: string, entity: EntityState): Column {
    return { sql: `${alias}.${Reserved.Key}`, values: [], type: undefined, entity };
  }
  /** The members of the to-many relationship at the end of a path of to-one relationships. */
  members(
    source: Source,
    before: readonly RelationshipState[],
    relationship: RelationshipState,
  ): Members | undefined {
    const owner = before.at(-1)?.destination ?? source.entity,
      { destination } = relationship;
    const link = this.#table(owner).toManys.get(relationship.name);
    const alias = before.some(isToMany) ? undefined : this.reach(source, before);
    if (!link || !destination || !alias) return undefined;
    const member = newSource(`t${++this.#aliases}`, destination),
      pairs = `t${++this.#aliases}`;
    const { table } = this.#table(destination);
    const [from, tie] =
      link.kind === "join"
        ? [
            `${table} ${member.alias} JOIN ${link.table} ${pairs} ON ${pairs}.${link.target} = ${member.alias}.${Reserved.Key}`,
            `${pairs}.${link.source}`,
          ]
        : [`${table} ${member.alias}`, `${member.alias}.${link.column}`];
    return {
      source: member,
      owner: alias,
      select: (what, { sql, values, exact }) => ({
        sql: `(SELECT ${what} FROM ${[from, ...member.joins].join(" ")} WHERE ${tie} = ${alias}.${Reserved.Key} AND ${sql})`,
        ...{ values, exact },
      }),
    };
  }
}
/** Combines the conditions of a predicate; `compare` translates the comparisons. */
export function translated(
  node: Expression,
  compare: (node: Extract<Expression, { kind: "compare" }>) => Fragment | undefined,
): Fragment | undefined {
  switch (node.kind) {
    case "constant":
      return constant(node.value);
    case "not":
      return negated(translated(node.child, compare));
    case "and":
      return every(node.children.map((child) => translated(child, compare)));
    case "or":
      return some(node.children.map((child) => translated(child, compare)));
    case "compare":
      return compare(node);
    default:
      return undefined;
  }
}
