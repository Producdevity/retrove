import { compareNames, familyOf, rootsOf } from "../model/structure";
import { isToMany } from "../model/state";
import type {
  AttributeState,
  EntityState,
  ModelState,
  PropertyState,
  RelationshipState,
} from "../model/state";
import { columnType, joinNames, ORDER_PREFIX, Reserved, upper } from "./schema-names";

export interface ToOneColumn {
  readonly relationship: RelationshipState;
  readonly column: string;
  /** Holds the entity number of a destination that has subentities. */
  readonly entityColumn: string | undefined;
}
/** A to-many relationship kept as a column of the destination's table. */
export interface ForeignLink {
  readonly kind: "foreign";
  readonly relationship: RelationshipState;
  readonly table: string;
  readonly column: string;
  readonly order: string | undefined;
}
/** A to-many relationship kept in a table of pairs. */
export interface JoinLink {
  readonly kind: "join";
  readonly relationship: RelationshipState;
  readonly table: string;
  readonly source: string;
  readonly target: string;
  readonly order: string | undefined;
}
export type ToManyLink = ForeignLink | JoinLink;
export interface EntityTable {
  readonly entity: EntityState;
  readonly number: number;
  readonly table: string;
  readonly attributes: ReadonlyMap<string, { attribute: AttributeState; column: string }>;
  readonly toOnes: ReadonlyMap<string, ToOneColumn>;
  readonly toManys: ReadonlyMap<string, ToManyLink>;
}
export interface ColumnShape {
  readonly name: string;
  readonly type: string;
  readonly indexed: boolean;
}
interface MutableTable extends EntityTable {
  readonly attributes: Map<string, { attribute: AttributeState; column: string }>;
  readonly toOnes: Map<string, ToOneColumn>;
  readonly toManys: Map<string, ToManyLink>;
}
/** What an existing file holds. */
export interface ExistingLayout {
  readonly tables: ReadonlyMap<string, readonly string[]>;
  readonly numbers: ReadonlyMap<string, number>;
}
/** The file does not hold what the model describes. */
export class LayoutMismatch extends Error {}

/** Lays a model out in tables as Core Data's SQLite store does, or finds it in an existing file. */
export class Schema {
  readonly entities = new Map<string, EntityTable>();
  readonly byNumber = new Map<number, EntityTable>();
  /** The columns of each entity table and each join table, to create them. */
  readonly shapes = new Map<string, ColumnShape[]>();
  readonly joins = new Map<string, readonly string[]>();
  readonly #roots: readonly EntityState[];
  constructor(
    model: ModelState,
    configuration: string | undefined,
    private readonly existing?: ExistingLayout,
  ) {
    this.#roots = rootsOf(model, configuration);
    const tables = this.#number();
    for (const table of tables) this.#columns(table);
    for (const table of tables) this.#toManys(table);
  }
  get roots(): readonly EntityState[] {
    return this.#roots;
  }
  of(entity: EntityState): EntityTable {
    const table = this.entities.get(entity.name);
    if (!table) throw new LayoutMismatch(`The store has no entity ${entity.name}`);
    return table;
  }
  /** Tables of a family in creation order, with a number each. */
  #number(): MutableTable[] {
    const all: MutableTable[] = [];
    for (const root of this.#roots)
      for (const entity of familyOf(root)) {
        const number = this.existing ? this.existing.numbers.get(entity.name) : all.length + 1;
        if (!number) throw new LayoutMismatch(`The store has no entity ${entity.name}`);
        const table: MutableTable = {
          ...{ entity, number, table: upper(root.name) },
          ...{ attributes: new Map(), toOnes: new Map(), toManys: new Map() },
        };
        all.push(table);
        this.entities.set(entity.name, table);
        this.byNumber.set(number, table);
      }
    return all;
  }
  #shape(table: string): ColumnShape[] {
    let shape = this.shapes.get(table);
    if (!shape) this.shapes.set(table, (shape = []));
    return shape;
  }
  #add(table: string, wanted: string, type: string, indexed: boolean): string {
    const shape = this.#shape(table),
      used = new Set(shape.map((column) => column.name));
    let name = wanted;
    for (let index = 1; used.has(name); index++) name = `${wanted}${index}`;
    if (this.existing && !this.existing.tables.get(table)?.includes(name))
      throw new LayoutMismatch(`Table ${table} has no column ${name}`);
    shape.push({ name, type, indexed });
    return name;
  }
  #columns(table: MutableTable): void {
    const { superentity } = table.entity;
    const above = superentity && this.entities.get(superentity.name);
    for (const [name, column] of above?.attributes ?? []) table.attributes.set(name, column);
    for (const [name, column] of above?.toOnes ?? []) table.toOnes.set(name, column);
    for (const property of [...table.entity.own].sort(compareNames))
      if (!property.transient) this.#property(table, property);
  }
  #property(table: MutableTable, property: PropertyState): void {
    if (property.kind === "attribute") {
      const column = this.#add(
        table.table,
        upper(property.name),
        columnType(property.type),
        property.indexed,
      );
      table.attributes.set(property.name, { attribute: property, column });
    } else if (property.kind === "relationship" && !isToMany(property)) {
      const destination = this.#destination(property);
      if (!destination) return;
      const column = this.#add(table.table, upper(property.name), "INTEGER", true);
      const entityColumn = destination.entity.subentities.length
        ? this.#entityColumn(table.table, destination.number, property.name)
        : undefined;
      table.toOnes.set(property.name, { relationship: property, column, entityColumn });
    }
  }
  #destination(relationship: RelationshipState): EntityTable | undefined {
    return relationship.destination && this.entities.get(relationship.destination.name);
  }
  #entityColumn(table: string, number: number, name: string): string | undefined {
    const wanted = `${Reserved.Prefix}${number}_${name.toUpperCase()}`;
    if (this.existing && !this.existing.tables.get(table)?.includes(wanted)) return undefined;
    return this.#add(table, wanted, "INTEGER", false);
  }
  #optional(table: string, column: string): string | undefined {
    if (this.existing?.tables.get(table)?.includes(column) === false) return undefined;
    if (this.#shape(table).some((shape) => shape.name === column)) return column;
    return this.#add(table, column, "INTEGER", false);
  }
  #toManys(table: MutableTable): void {
    const { superentity } = table.entity;
    const above = superentity && this.entities.get(superentity.name);
    for (const [name, link] of above?.toManys ?? []) table.toManys.set(name, link);
    for (const property of [...table.entity.own].sort(compareNames))
      if (property.kind === "relationship" && isToMany(property) && !property.transient) {
        const link = this.#link(table, property);
        if (link) table.toManys.set(property.name, link);
      }
  }
  #link(table: EntityTable, relationship: RelationshipState): ToManyLink | undefined {
    const destination = this.#destination(relationship),
      { inverse } = relationship;
    if (!destination) return undefined;
    if (inverse && isToMany(inverse)) return this.#join(table, destination, relationship, inverse);
    const column = inverse
      ? destination.toOnes.get(inverse.name)?.column
      : this.#add(
          destination.table,
          `${Reserved.Prefix}${table.number}${relationship.name.toUpperCase()}`,
          "INTEGER",
          true,
        );
    if (column === undefined)
      throw new LayoutMismatch(`No column leads back from ${relationship.name}`);
    const order = relationship.ordered
      ? this.#optional(destination.table, `${ORDER_PREFIX}${column.slice(1)}`)
      : undefined;
    return { kind: "foreign", relationship, table: destination.table, column, order };
  }
  #join(
    table: EntityTable,
    destination: EntityTable,
    relationship: RelationshipState,
    inverse: RelationshipState,
  ): JoinLink {
    const owner = this.entities.get(relationship.entity?.name ?? "") ?? table,
      other = this.entities.get(inverse.entity?.name ?? "") ?? destination;
    const names = joinNames(
      { relationship, number: owner.number },
      { relationship: inverse, number: other.number },
    );
    const columns = [names.source, names.target];
    const found = names.tables.find((name) => {
      const present = this.existing?.tables.get(name);
      return !this.existing || columns.every((column) => present?.includes(column));
    });
    if (!found) throw new LayoutMismatch(`No table joins ${relationship.name}`);
    const has = (order: string | undefined) =>
      order && (!this.existing || this.existing.tables.get(found)?.includes(order))
        ? order
        : undefined;
    const [order, back] = [has(names.order), has(names.inverseOrder)];
    const known = this.joins.get(found) ?? [];
    this.joins.set(found, [
      ...new Set([...known, ...columns, ...[order, back].filter((name) => name !== undefined)]),
    ]);
    return {
      ...{ kind: "join", relationship, table: found, order },
      ...{ source: names.source, target: names.target },
    };
  }
}
