import { ErrorCode } from "../constants";
import { CoreDataError } from "../errors";
import { rootOf } from "../model/structure";
import type { EntityState } from "../model/state";
import { ObjectId, type Cell, type LinkChange, type RowChange, type SaveSet } from "./cells";
import type { Database, SqlValue } from "./database";
import type { Records } from "./records";
import type { EntityTable, ForeignLink, JoinLink, Schema } from "./schema";
import { REFLEXIVE, Reserved } from "./schema-names";

/** The distance between neighbours in an ordered relationship. */
const ORDER_STEP = 1024;
const FIRST_VERSION = 1;

type Write = readonly [string, SqlValue];
/** The key of a saved record; a temporary one would lead to an unrelated record later. */
function keyOf(id: ObjectId): number {
  const { current } = id;
  if (current.temporary)
    throw new CoreDataError(
      ErrorCode.ReferentialIntegrity,
      `A relationship leads to an unsaved object of ${current.entity.name}`,
    );
  return current.key;
}
const plain = (cell: Cell): SqlValue => (cell instanceof ObjectId ? keyOf(cell) : cell);

/** Writes saves into the tables of a store. */
export class Writer {
  readonly #database: Database;
  readonly #schema: Schema;
  constructor(
    private readonly records: Records,
    /** The last key given out in each table since the file was opened. */
    private readonly lastKeys: Map<string, number>,
  ) {
    this.#database = records.database;
    this.#schema = records.schema;
  }
  /** The last key a family of entities used, also for a record that is gone. */
  lastKey(entity: EntityState): number {
    const root = this.#schema.of(rootOf(entity));
    const [row] = this.#database.all(
      `SELECT MAX(COALESCE((SELECT Z_MAX FROM ${Reserved.Keys} WHERE ${Reserved.Entity} = ?), 0), COALESCE((SELECT MAX(${Reserved.Key}) FROM ${root.table}), 0))`,
      [root.number],
    );
    return Math.max(Number(row?.[0]), this.lastKeys.get(root.table) ?? 0);
  }
  setLastKey(entity: EntityState, key: number): void {
    this.#database.all(`UPDATE ${Reserved.Keys} SET Z_MAX = ? WHERE ${Reserved.Entity} = ?`, [
      key,
      this.#schema.of(rootOf(entity)).number,
    ]);
  }
  /** Ids for `count` new records of an entity; keys are never used twice, and saved with a record. */
  newIds(entity: EntityState, count: number): ObjectId[] {
    const last = this.lastKey(entity);
    this.lastKeys.set(this.#schema.of(rootOf(entity)).table, last + count);
    return Array.from({ length: count }, (_, index) =>
      this.records.ids.of(entity, last + index + 1),
    );
  }
  save(changes: SaveSet): void {
    this.#database.transaction(() => {
      for (const change of changes.inserted) this.#insert(change);
      for (const change of changes.updated) this.#update(change);
      for (const change of [...changes.inserted, ...changes.updated]) this.#links(change);
      for (const id of changes.deleted) this.#delete(id);
      const families = new Set(changes.inserted.map((change) => rootOf(change.id.entity)));
      for (const root of families) this.setLastKey(root, this.lastKey(root));
    });
    for (const change of changes.inserted)
      this.records.remember({ id: change.id, version: FIRST_VERSION, cells: change.cells });
    for (const change of changes.updated) this.#refresh(change);
    for (const id of changes.deleted) this.records.forget(id);
  }
  #refresh(change: RowChange): void {
    this.records.forget(change.id);
    this.records.row(change.id);
  }
  #writes(table: EntityTable, cells: ReadonlyMap<string, Cell>): Write[] {
    const writes: Write[] = [];
    for (const [name, cell] of cells) {
      const attribute = table.attributes.get(name),
        toOne = table.toOnes.get(name);
      if (attribute) writes.push([attribute.column, plain(cell)]);
      if (!toOne) continue;
      writes.push([toOne.column, plain(cell)]);
      if (toOne.entityColumn)
        writes.push([
          toOne.entityColumn,
          cell instanceof ObjectId ? this.#schema.of(cell.current.entity).number : null,
        ]);
    }
    return writes;
  }
  #insert(change: RowChange): void {
    const table = this.#schema.of(change.id.entity);
    const writes: Write[] = [
      [Reserved.Key, change.id.key],
      [Reserved.Entity, table.number],
      [Reserved.Version, FIRST_VERSION],
      ...this.#writes(table, change.cells),
    ];
    this.#database.all(
      `INSERT INTO ${table.table} (${writes.map(([name]) => name).join(", ")}) VALUES (${writes.map(() => "?").join(", ")})`,
      writes.map(([, value]) => value),
    );
  }
  #update(change: RowChange): void {
    const table = this.#schema.of(change.id.entity),
      writes = this.#writes(table, change.cells);
    const assignments = [
      `${Reserved.Version} = ${Reserved.Version} + 1`,
      ...writes.map(([name]) => `${name} = ?`),
    ];
    this.#database.all(
      `UPDATE ${table.table} SET ${assignments.join(", ")} WHERE ${Reserved.Key} = ?`,
      [...writes.map(([, value]) => value), change.id.key],
    );
  }
  #delete(id: ObjectId): void {
    const { table, toManys } = this.#schema.of(id.entity);
    for (const link of toManys.values()) {
      if (link.kind !== "join") {
        if (!link.relationship.inverse)
          this.#database.all(
            `UPDATE ${link.table} SET ${link.column} = NULL WHERE ${link.column} = ?`,
            [id.key],
          );
        continue;
      }
      const columns = link.target === REFLEXIVE ? [link.source, link.target] : [link.source];
      for (const column of columns)
        this.#database.all(`DELETE FROM ${link.table} WHERE ${column} = ?`, [id.key]);
    }
    this.#database.all(`DELETE FROM ${table} WHERE ${Reserved.Key} = ?`, [id.key]);
  }
  #links(change: RowChange): void {
    const { toManys } = this.#schema.of(change.id.entity);
    for (const [name, links] of change.links) {
      const link = toManys.get(name);
      if (link?.kind === "join") this.#joinLinks(change.id, link, links);
      else if (link) this.#foreignLinks(change.id, link, links);
    }
  }
  #joinLinks(id: ObjectId, link: JoinLink, change: LinkChange): void {
    const pair = `${link.source} = ? AND ${link.target} = ?`;
    for (const member of change.removed)
      this.#database.all(`DELETE FROM ${link.table} WHERE ${pair}`, [id.key, keyOf(member)]);
    for (const member of change.added)
      this.#database.all(
        `INSERT OR IGNORE INTO ${link.table} (${link.source}, ${link.target}) VALUES (?, ?)`,
        [id.key, keyOf(member)],
      );
    if (link.order && change.order)
      for (const [index, member] of change.order.entries())
        this.#database.all(`UPDATE ${link.table} SET ${link.order} = ? WHERE ${pair}`, [
          (index + 1) * ORDER_STEP,
          id.key,
          keyOf(member),
        ]);
  }
  #foreignLinks(id: ObjectId, link: ForeignLink, change: LinkChange): void {
    const set = (assignment: string, values: readonly SqlValue[]) =>
      this.#database.all(
        `UPDATE ${link.table} SET ${assignment} WHERE ${Reserved.Key} = ?`,
        values,
      );
    // With an inverse the member's own record holds the link.
    if (!link.relationship.inverse) {
      for (const member of change.removed)
        this.#database.all(
          `UPDATE ${link.table} SET ${link.column} = NULL WHERE ${Reserved.Key} = ? AND ${link.column} = ?`,
          [keyOf(member), id.key],
        );
      for (const member of change.added) set(`${link.column} = ?`, [id.key, keyOf(member)]);
    }
    if (link.order && change.order)
      for (const [index, member] of change.order.entries())
        set(`${link.order} = ?`, [(index + 1) * ORDER_STEP, keyOf(member)]);
  }
}
