import type { QuartzTable, TableMemory } from "../../graphics/core-graphics/quartz-table";
import type { HandleTable } from "../../graphics/core-graphics/quartz-types";
import type { PdfPage } from "../../graphics/pdf/file/pages";
import type { OpenDocument } from "./runtime";

const HANDLE_BYTES = 4;
interface PageEntry {
  readonly page: PdfPage;
  /** The CGPDFDocument the page belongs to. */
  readonly document: number;
  /** How often the guest retained the page, which keeps the document too. */
  retains: number;
}
/** CGPDFPages. The document owns them; retaining one retains its document. */
export class PageTable implements HandleTable {
  private readonly entries = new Map<number, PageEntry>();
  constructor(
    private readonly memory: TableMemory,
    private readonly documents: QuartzTable<OpenDocument>,
  ) {}
  add(page: PdfPage, document: number): number {
    const pointer = this.memory.allocate(HANDLE_BYTES);
    if (pointer) this.entries.set(pointer, { page, document, retains: 0 });
    return pointer;
  }
  get(pointer: number): PageEntry | undefined {
    return this.entries.get(pointer);
  }
  has(pointer: number): boolean {
    return this.entries.has(pointer);
  }
  retain(pointer: number): number {
    const entry = this.entries.get(pointer);
    if (!entry) return 0;
    entry.retains++;
    this.documents.retain(entry.document);
    return pointer;
  }
  release(pointer: number): Promise<void> | void {
    const entry = this.entries.get(pointer);
    if (!entry?.retains) return;
    entry.retains--;
    return this.documents.release(entry.document);
  }
  refs(pointer: number): number | undefined {
    const entry = this.entries.get(pointer);
    return entry && entry.retains + 1;
  }
  remove(pointer: number): void {
    this.entries.delete(pointer);
    this.memory.free(pointer);
  }
}
