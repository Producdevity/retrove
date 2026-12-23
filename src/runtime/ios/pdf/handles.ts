import type { TableMemory } from "../../graphics/core-graphics/quartz-table";
import type { PdfDocument } from "../../graphics/pdf/file/document";
import type { PdfObject } from "../../graphics/pdf/file/objects";
import { textBytes } from "../../graphics/pdf/file/characters";

const HANDLE_BYTES = 4;
export interface HandleMemory extends TableMemory {
  write(address: number, bytes: Uint8Array): void;
}
/** A document or scanner and the guest memory that lives as long as it does. */
export class Owner {
  private readonly pointers = new Map<PdfObject, number>();
  private readonly texts = new Map<string, number>();
  private readonly buffers = new Map<Uint8Array, number>();
  constructor(
    private readonly handles: Handles,
    readonly document: PdfDocument,
  ) {}
  /** The CGPDFObject, array, dictionary, stream or string behind an object. */
  pointer(object: PdfObject): number {
    let pointer = this.pointers.get(object);
    if (pointer === undefined) {
      pointer = this.handles.add(object, this);
      this.pointers.set(object, pointer);
    }
    return pointer;
  }
  /** A C string with one byte for each character. */
  text(value: string): number {
    let pointer = this.texts.get(value);
    if (pointer === undefined) {
      pointer = this.handles.store(textBytes(`${value}\0`));
      this.texts.set(value, pointer);
    }
    return pointer;
  }
  /** Bytes with a zero behind them. */
  bytes(value: Uint8Array): number {
    let pointer = this.buffers.get(value);
    if (pointer === undefined) {
      const ended = new Uint8Array(value.length + 1);
      ended.set(value);
      pointer = this.handles.store(ended);
      this.buffers.set(value, pointer);
    }
    return pointer;
  }
  close(): void {
    for (const pointer of this.pointers.values()) this.handles.remove(pointer);
    for (const pointer of [...this.texts.values(), ...this.buffers.values()])
      this.handles.memory.free(pointer);
    this.pointers.clear();
    this.texts.clear();
    this.buffers.clear();
  }
}
export interface HeldObject {
  readonly object: PdfObject;
  readonly owner: Owner;
}
/** The guest pointers of PDF objects, which the guest borrows and never frees. */
export class Handles {
  private readonly held = new Map<number, HeldObject>();
  constructor(readonly memory: HandleMemory) {}
  add(object: PdfObject, owner: Owner): number {
    const pointer = this.memory.allocate(HANDLE_BYTES);
    if (pointer) this.held.set(pointer, { object, owner });
    return pointer;
  }
  get(pointer: number): HeldObject | undefined {
    return this.held.get(pointer);
  }
  remove(pointer: number): void {
    this.held.delete(pointer);
    this.memory.free(pointer);
  }
  store(bytes: Uint8Array): number {
    const pointer = this.memory.allocate(bytes.length);
    if (pointer) this.memory.write(pointer, bytes);
    return pointer;
  }
}
