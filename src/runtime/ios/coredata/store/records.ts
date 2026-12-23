import { rootOf } from "../model/structure";
import { isToMany, type EntityState, type RelationshipState } from "../model/state";
import type { Cell, ObjectId, Row } from "./cells";
import type { Database, SqlValue } from "./database";
import type { Ids } from "./ids";
import type { EntityTable, Schema, ToManyLink, ToOneColumn } from "./schema";
import { Reserved } from "./schema-names";

/** Rows kept in memory, so that firing a fault does not go to the database again. */
const CACHED_ROWS = 20_000;
const FIXED = [Reserved.Key, Reserved.Entity, Reserved.Version];
export const ALIAS = "t0";

export interface RowQuery {
  readonly entity: EntityState;
  readonly subentities: boolean;
  /** Joins, conditions and what follows them, over the table called `t0`. */
  readonly joins: string;
  readonly where: string;
  readonly order: string;
  readonly values: readonly SqlValue[];
  readonly limit: number;
  readonly offset: number;
}
interface Plan {
  readonly columns: readonly string[];
  readonly positions: ReadonlyMap<string, number>;
}

/** Reads records out of the tables of a store. */
export class Records {
  readonly #cache = new Map<ObjectId, Row>();
  readonly #plans = new Map<string, Plan>();
  constructor(
    readonly database: Database,
    readonly schema: Schema,
    readonly ids: Ids,
  ) {}
  /** The columns that hold everything about any member of an entity's table. */
  #plan(table: string): Plan {
    let plan = this.#plans.get(table);
    if (plan) return plan;
    const shape = (this.schema.shapes.get(table) ?? []).map((column) => column.name),
      columns = [...FIXED, ...shape];
    plan = { columns, positions: new Map(columns.map((name, index) => [name, index])) };
    this.#plans.set(table, plan);
    return plan;
  }
  /** Finds which member of a family a key belongs to. */
  id(entity: EntityState, key: number): ObjectId {
    const known = this.ids.find(entity, key);
    if (known) return known;
    const { table } = this.schema.of(entity);
    const family = rootOf(entity).subentities.length;
    const [row] = family
      ? this.database.all(`SELECT ${Reserved.Entity} FROM ${table} WHERE ${Reserved.Key} = ?`, [
          key,
        ])
      : [];
    return this.ids.of(this.schema.byNumber.get(Number(row?.[0]))?.entity ?? entity, key);
  }
  #destination(values: readonly SqlValue[], plan: Plan, column: ToOneColumn): ObjectId | null {
    const at = (name: string) => values[plan.positions.get(name) ?? -1] ?? null;
    const key = at(column.column),
      { destination } = column.relationship;
    if (key === null || !destination) return null;
    const exact = column.entityColumn && this.schema.byNumber.get(Number(at(column.entityColumn)));
    return exact ? this.ids.of(exact.entity, Number(key)) : this.id(destination, Number(key));
  }
  #row(values: readonly SqlValue[], plan: Plan): Row {
    const [key, number, version] = values;
    const table = this.schema.byNumber.get(Number(number));
    if (!table) throw new Error(`The store has a record of an unknown entity ${Number(number)}`);
    const cells = new Map<string, Cell>();
    for (const [name, { column }] of table.attributes)
      cells.set(name, values[plan.positions.get(column) ?? -1] ?? null);
    for (const [name, column] of table.toOnes)
      cells.set(name, this.#destination(values, plan, column));
    return this.remember({
      id: this.ids.of(table.entity, Number(key)),
      version: Number(version),
      cells,
    });
  }
  remember(row: Row): Row {
    this.#cache.delete(row.id);
    this.#cache.set(row.id, row);
    if (this.#cache.size > CACHED_ROWS)
      for (const [id] of this.#cache) {
        this.#cache.delete(id);
        break;
      }
    return row;
  }
  /** This store's id for a record of another store on the same file. */
  known(id: ObjectId): ObjectId | undefined {
    const table = this.schema.entities.get(id.entity.name);
    return table && this.ids.find(table.entity, id.key);
  }
  forget(id: ObjectId): void {
    this.#cache.delete(id);
  }
  forgetAll(): void {
    this.#cache.clear();
  }
  row(id: ObjectId): Row | undefined {
    const known = this.#cache.get(id);
    if (known) return known;
    const { table } = this.schema.of(id.entity),
      plan = this.#plan(table);
    const [values] = this.database.all(
      `SELECT ${plan.columns.join(", ")} FROM ${table} WHERE ${Reserved.Key} = ?`,
      [id.key],
    );
    return values && this.#row(values, plan);
  }
  /** The condition that keeps a query to an entity, with or without what is below it. */
  members(entity: EntityState, subentities: boolean, alias: string): string | undefined {
    const wanted = (table: EntityTable) =>
      subentities ? below(table.entity, entity) : table.entity.name === entity.name;
    const { table } = this.schema.of(entity);
    const family = [...this.schema.entities.values()].filter((member) => member.table === table);
    const numbers = family.filter(wanted).map((member) => member.number);
    if (numbers.length === family.length) return undefined;
    return `${alias}.${Reserved.Entity} IN (${numbers.join(", ")})`;
  }
  #tail(query: RowQuery): string {
    const { entity, subentities, joins, where, order } = query;
    const conditions = [this.members(entity, subentities, ALIAS), where].filter(Boolean);
    return [
      `FROM ${this.schema.of(entity).table} ${ALIAS} ${joins}`,
      conditions.length ? `WHERE ${conditions.join(" AND ")}` : "",
      order ? `ORDER BY ${order}` : "",
      query.limit || query.offset ? `LIMIT ${query.limit || -1} OFFSET ${query.offset}` : "",
    ].join(" ");
  }
  rows(query: RowQuery): Row[] {
    const plan = this.#plan(this.schema.of(query.entity).table),
      columns = plan.columns.map((name) => `${ALIAS}.${name}`).join(", ");
    return this.database
      .all(`SELECT ${columns} ${this.#tail(query)}`, query.values)
      .map((values) => this.#row(values, plan));
  }
  /** The ids alone, for requests that ask for no values. */
  matching(query: RowQuery): ObjectId[] {
    return this.database
      .all(
        `SELECT ${ALIAS}.${Reserved.Key}, ${ALIAS}.${Reserved.Entity} ${this.#tail(query)}`,
        query.values,
      )
      .map(([key, number]) =>
        this.ids.of(this.schema.byNumber.get(Number(number))?.entity ?? query.entity, Number(key)),
      );
  }
  count(query: RowQuery): number {
    const [row] = this.database.all(
      `SELECT COUNT(*) FROM (SELECT 1 ${this.#tail(query)})`,
      query.values,
    );
    return Number(row?.[0]);
  }
  link(entity: EntityState, relationship: RelationshipState): ToManyLink | undefined {
    return isToMany(relationship)
      ? this.schema.of(entity).toManys.get(relationship.name)
      : undefined;
  }
  /** The members of a to-many relationship, in their order when it has one. */
  related(id: ObjectId, relationship: RelationshipState): ObjectId[] {
    const link = this.link(id.entity, relationship),
      { destination } = relationship;
    if (!link || !destination) return [];
    const table = this.schema.of(destination).table;
    const order = link.order ? `${link.kind === "join" ? "j" : ALIAS}.${link.order}, ` : "";
    const from =
      link.kind === "join"
        ? `${link.table} j JOIN ${table} ${ALIAS} ON ${ALIAS}.${Reserved.Key} = j.${link.target} WHERE j.${link.source} = ?`
        : `${table} ${ALIAS} WHERE ${ALIAS}.${link.column} = ?`;
    return this.database
      .all(
        `SELECT ${ALIAS}.${Reserved.Key}, ${ALIAS}.${Reserved.Entity} FROM ${from} ORDER BY ${order}${ALIAS}.${Reserved.Key}`,
        [id.key],
      )
      .map(([key, number]) =>
        this.ids.of(this.schema.byNumber.get(Number(number))?.entity ?? destination, Number(key)),
      );
  }
}
function below(entity: EntityState, ancestor: EntityState): boolean {
  for (let at: EntityState | undefined = entity; at; at = at.superentity)
    if (at.name === ancestor.name) return true;
  return false;
}
