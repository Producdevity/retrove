import { externalFiles } from "../context/source";
import {
  isToMany,
  type AttributeState,
  type EntityState,
  type RelationshipState,
} from "../model/state";
import { propertiesOf, rootOf } from "../model/structure";
import type { ValueCodec } from "../object/values";
import { ObjectId, type Cell, type LinkChange, type Row } from "../store/cells";
import type { Records } from "../store/records";
import type { StoreState } from "../store/state";
import { formerProperty, type InferredMapping } from "./inference";

/** A record of the new store while it is put together. */
interface NewRow {
  readonly id: ObjectId;
  readonly cells: Map<string, Cell>;
  readonly links: Map<string, LinkChange>;
}

/** Fills a new store with the records of an old one. */
export class StoreRewriter {
  /** What each old entity has become. */
  readonly #entities = new Map<string, EntityState>();
  /** What to add to the keys of each old family, where several become one. */
  readonly #offsets = new Map<string, number>();
  /** The new records by their old ids, and by their new ones. */
  readonly #rows = new Map<ObjectId, NewRow>();
  readonly #moves = new Map<ObjectId, NewRow>();
  readonly #old: Records;
  readonly #new: Records;
  constructor(
    private readonly codec: ValueCodec,
    private readonly source: StoreState,
    private readonly target: StoreState,
    { entities }: InferredMapping,
    private readonly readFile: (path: string) => Promise<Uint8Array | undefined>,
  ) {
    this.#old = source.records;
    this.#new = target.records;
    for (const mapping of entities)
      if (mapping.source && mapping.destination && target.has(mapping.destination))
        this.#entities.set(mapping.source.name, mapping.destination);
  }
  async run(): Promise<void> {
    const ends = new Map<EntityState, number>();
    for (const root of this.source.schema.roots) {
      const rows = this.#old.rows({
        ...{ entity: root, subentities: true, joins: "", where: "", order: "t0.Z_PK" },
        ...{ values: [], limit: 0, offset: 0 },
      });
      const families = new Set(
        rows.flatMap((row) => {
          const entity = this.#entities.get(row.id.entity.name);
          return entity ? [rootOf(entity)] : [];
        }),
      );
      const offset = Math.max(0, ...[...families].map((family) => ends.get(family) ?? 0));
      this.#offsets.set(root.name, offset);
      const last = Math.max(rows.at(-1)?.id.key ?? 0, this.source.lastKey(root));
      for (const family of families) ends.set(family, offset + last);
      for (const row of rows) await this.#copy(row);
    }
    for (const [id, row] of this.#rows) this.#relate(id, row);
    this.target.save({ inserted: [...this.#rows.values()], updated: [], deleted: [] });
    for (const [root, last] of ends) this.target.setLastKey(root, last);
  }
  #moved(id: ObjectId): ObjectId | undefined {
    const entity = this.#entities.get(id.entity.name);
    if (!entity) return undefined;
    return this.#new.ids.of(entity, id.key + (this.#offsets.get(rootOf(id.entity).name) ?? 0));
  }
  async #copy(row: Row): Promise<void> {
    const id = this.#moved(row.id);
    if (!id) return;
    const cells = new Map<string, Cell>();
    for (const property of propertiesOf(id.entity).values()) {
      if (property.transient || property.kind !== "attribute") continue;
      const former = formerProperty(row.id.entity, property);
      let cell: Cell = null;
      if (former?.kind === "attribute")
        cell = await this.#converted(row.cells.get(former.name) ?? null, former, property);
      if (cell === null && !property.optional && property.defaultValue)
        cell = await this.codec.cell(property, property.defaultValue);
      if (!former && property.defaultValue)
        cell = await this.codec.cell(property, property.defaultValue);
      cells.set(property.name, cell);
    }
    const made: NewRow = { id, cells, links: new Map() };
    this.#rows.set(row.id, made);
    this.#moves.set(id, made);
  }
  /** Values are the same in both stores unless only one may keep them in files of their own. */
  async #converted(cell: Cell, from: AttributeState, to: AttributeState): Promise<Cell> {
    if (cell === null || from.externalStorage === to.externalStorage) return cell;
    const files = externalFiles(this.readFile, this.source);
    const value = await this.codec.guest(from, cell, files);
    return value ? this.codec.cell(to, value) : null;
  }
  #relate(old: ObjectId, row: NewRow): void {
    for (const property of propertiesOf(row.id.entity).values()) {
      if (property.transient || property.kind !== "relationship") continue;
      const former = formerProperty(old.entity, property);
      if (former?.kind !== "relationship") continue;
      const members = this.#members(old, former);
      if (isToMany(property)) this.#link(row, property, members);
      else row.cells.set(property.name, members[0] ?? null);
    }
  }
  /** The new ids of the objects an old record is related to, without those that are gone. */
  #members(old: ObjectId, relationship: RelationshipState): ObjectId[] {
    const cell = isToMany(relationship) ? null : this.#old.row(old)?.cells.get(relationship.name);
    const ids = isToMany(relationship)
      ? this.#old.related(old, relationship)
      : cell instanceof ObjectId
        ? [cell]
        : [];
    return ids
      .flatMap((id) => (this.#rows.has(id) ? [this.#moved(id)] : []))
      .filter((id) => id !== undefined);
  }
  #link(row: NewRow, relationship: RelationshipState, members: readonly ObjectId[]): void {
    if (!members.length) return;
    const order = relationship.ordered ? members : undefined;
    row.links.set(relationship.name, { added: members, removed: [], order });
    const { inverse } = relationship;
    if (!inverse || isToMany(inverse)) return;
    // The members' own records hold the link, which the old store may have kept elsewhere.
    for (const member of members) this.#moves.get(member)?.cells.set(inverse.name, row.id);
  }
}
