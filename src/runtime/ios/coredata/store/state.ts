import type { EntityState } from "../model/state";
import type { ObjectId, SaveSet, StoreIdentity } from "./cells";
import { writeMetadata, type Metadata } from "./creation";
import type { StoreFile } from "./file";
import { Ids } from "./ids";
import { Records } from "./records";
import type { Schema } from "./schema";
import { Writer } from "./writing";

export interface StoreSettings {
  readonly type: string;
  readonly configuration: string | undefined;
  readonly path: string | undefined;
  readonly readOnly: boolean;
}
/** One store of a coordinator. */
export class StoreState implements StoreIdentity {
  /** The guest's NSPersistentStore. */
  pointer = 0;
  /** Retained guest objects, or 0. */
  url = 0;
  options = 0;
  coordinator = 0;
  readOnly: boolean;
  metadata: Metadata;
  readonly records: Records;
  readonly #writer: Writer;
  constructor(
    readonly settings: StoreSettings,
    readonly file: StoreFile,
    readonly schema: Schema,
    metadata: Metadata,
  ) {
    this.metadata = metadata;
    this.readOnly = settings.readOnly;
    this.records = new Records(file.database, schema, new Ids(this));
    this.#writer = new Writer(this.records);
    file.hold(this.records);
  }
  get uuid(): string {
    return this.metadata.uuid;
  }
  has(entity: EntityState): boolean {
    return this.schema.entities.has(entity.name);
  }
  newIds(entity: EntityState, count: number): ObjectId[] {
    return this.#writer.newIds(entity, count);
  }
  lastKey(entity: EntityState): number {
    return this.#writer.lastKey(entity);
  }
  setLastKey(entity: EntityState, key: number): void {
    this.#writer.setLastKey(entity, key);
  }
  /** Writes a save to the database; `flush` makes it last. */
  save(changes: SaveSet): void {
    this.#writer.save(changes);
    this.file.changed(this.records, [
      ...changes.updated.map((change) => change.id),
      ...changes.deleted,
    ]);
  }
  setMetadata(metadata: Metadata): void {
    this.metadata = metadata;
    writeMetadata(this.file.database, metadata);
  }
  close(): void {
    this.file.release(this.records);
    this.pointer = 0;
  }
}
