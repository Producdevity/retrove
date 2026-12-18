import type { GuestArguments, HostResult } from "../../objc/host";
import type { ExceptionName } from "../exceptions";
import type { CallbackHost, CallbackRegistry } from "./callbacks";
import { PointerTable, type Entry } from "./table";

const WORD = 4;
const HEX = 16;
/** Bytes behind a table pointer; callbacks receive the address, nothing reads the memory. */
const TABLE_BYTES = 16;
/** NSMapEnumerator and NSHashEnumerator: three words, the first holding the snapshot id. */
const ENUMERATOR_TABLE_WORD = 1;
export const TableKind = { Map: "NSMapTable", Hash: "NSHashTable" } as const;
type Kind = (typeof TableKind)[keyof typeof TableKind];

export interface TableHost extends CallbackHost {
  alloc(bytes: number): number;
  autorelease(pointer: number): number;
  /** A retained NSArray of the items. */
  array(items: number[]): number;
  /** Raises an NSException in the guest; the result must be returned. */
  raise(
    name: (typeof ExceptionName)[keyof typeof ExceptionName],
    reason: string,
  ): Promise<HostResult>;
}
export type TableFunction = (a: GuestArguments) => HostResult | Promise<HostResult>;
interface TableRecord {
  readonly kind: Kind;
  readonly table: PointerTable;
  readonly keySlots: readonly number[];
  readonly valueSlots: readonly number[] | undefined;
}
interface Snapshot {
  readonly entries: Entry[];
  index: number;
}
/** The tables the C API created and the enumerations in progress. */
export class TableRegistry {
  private readonly tables = new Map<number, TableRecord>();
  private readonly snapshots = new Map<number, Snapshot>();
  private nextSnapshot = 1;
  constructor(
    readonly host: TableHost,
    readonly callbacks: CallbackRegistry,
  ) {}
  create(kind: Kind, keySlots: readonly number[], valueSlots?: readonly number[]): number {
    const pointer = this.host.alloc(TABLE_BYTES);
    const keys = this.callbacks.callbacks(pointer, keySlots);
    const values = valueSlots ? this.callbacks.callbacks(pointer, valueSlots) : undefined;
    const marker = kind === TableKind.Map ? (keySlots[keySlots.length - 1] ?? 0) : 0;
    this.tables.set(pointer, {
      kind,
      table: new PointerTable(keys, values, marker),
      keySlots,
      valueSlots,
    });
    return pointer;
  }
  get(pointer: number, kind: Kind): PointerTable {
    const record = this.tables.get(pointer);
    if (!record || record.kind !== kind)
      throw new Error(`0x${pointer.toString(HEX)} is not an ${kind} from the C table API`);
    return record.table;
  }
  async copy(pointer: number, kind: Kind): Promise<number> {
    const source = this.get(pointer, kind),
      record = this.tables.get(pointer);
    if (!record) throw new Error(`Unknown ${kind}`);
    const copy = this.create(kind, record.keySlots, record.valueSlots),
      target = this.get(copy, kind);
    for (const entry of source.entries()) await target.add(entry.key, entry.value);
    return copy;
  }
  async free(pointer: number, kind: Kind): Promise<void> {
    if (!pointer) return;
    await this.get(pointer, kind).clear();
    this.tables.delete(pointer);
    this.host.free(pointer);
  }
  /** Writes the enumerator struct into `destination`; it walks a snapshot of the entries. */
  begin(destination: number, pointer: number, kind: Kind): void {
    const id = this.nextSnapshot++;
    this.snapshots.set(id, { entries: this.get(pointer, kind).entries(), index: 0 });
    this.host.write(destination, id);
    this.host.write(destination + WORD * ENUMERATOR_TABLE_WORD, pointer);
  }
  next(enumerator: number): Entry | undefined {
    const snapshot = this.snapshots.get(this.host.read(enumerator));
    return snapshot?.entries[snapshot.index++];
  }
  end(enumerator: number): void {
    this.snapshots.delete(this.host.read(enumerator));
  }
}
