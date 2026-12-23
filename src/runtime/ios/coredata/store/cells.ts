import type { EntityState } from "../model/state";

/** What an id needs to know of the store that made it. */
export interface StoreIdentity {
  readonly uuid: string;
  /** The guest's NSPersistentStore, or 0 after its removal. */
  pointer: number;
}
/** The identity of one record. A store makes a single one for every row. */
export class ObjectId {
  /** The guest's NSManagedObjectID, made when something asks for it. */
  pointer = 0;
  /** The id a temporary one gave way to, and the temporary one before it. */
  #permanent: ObjectId | undefined;
  #origin: ObjectId | undefined;
  constructor(
    readonly store: StoreIdentity | undefined,
    readonly entity: EntityState,
    readonly key: number,
  ) {}
  get temporary(): boolean {
    return this.store === undefined;
  }
  /** The id after a save gave the object a permanent one. */
  get current(): ObjectId {
    return this.#permanent ?? this;
  }
  /** The same for a temporary id and the permanent one that replaced it, to look objects up by. */
  get identity(): ObjectId {
    return this.#origin ?? this;
  }
  become(permanent: ObjectId): void {
    this.#permanent = permanent;
    permanent.#origin = this;
  }
}
/** A value as a store keeps it. */
export type Cell = null | number | bigint | string | Uint8Array | ObjectId;

/** One record: its attributes and to-one relationships by property name. */
export interface Row {
  readonly id: ObjectId;
  /** Counts the saves that changed the record. */
  readonly version: number;
  readonly cells: ReadonlyMap<string, Cell>;
}
/** The members a to-many relationship gains and loses, or its whole new order. */
export interface LinkChange {
  readonly added: readonly ObjectId[];
  readonly removed: readonly ObjectId[];
  readonly order: readonly ObjectId[] | undefined;
}
export interface RowChange {
  readonly id: ObjectId;
  /** Every cell of a new record, or the changed ones. */
  readonly cells: ReadonlyMap<string, Cell>;
  readonly links: ReadonlyMap<string, LinkChange>;
}
export interface SaveSet {
  readonly inserted: readonly RowChange[];
  readonly updated: readonly RowChange[];
  readonly deleted: readonly ObjectId[];
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}
export function sameCell(left: Cell, right: Cell): boolean {
  if (left instanceof Uint8Array && right instanceof Uint8Array) return sameBytes(left, right);
  if (left instanceof ObjectId && right instanceof ObjectId) return left.current === right.current;
  if (typeof left === "bigint" && typeof right === "number") return Number(left) === right;
  if (typeof left === "number" && typeof right === "bigint") return left === Number(right);
  return left === right;
}
