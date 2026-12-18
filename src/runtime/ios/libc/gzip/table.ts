import { write32, type GuestMemory } from "../../../memory/guest-memory";
import type { GuestHeap } from "../guest-imports";
import { ZCode, type Failure } from "./codes";
import type { GzReader } from "./reader";
import type { GzWriter } from "./writer";

/** struct gzFile_s: have, next and pos. The macros that peek at it see an empty buffer. */
const GZFILE_BYTES = 16;
const NO_MEMORY_TEXT = "out of memory";

export interface GzFile {
  readonly fd: number;
  readonly path: string;
  readonly reader?: GzReader;
  readonly writer?: GzWriter;
  message?: { readonly text: string; readonly pointer: number };
}

/** The open gz files, keyed by the gzFile pointer the guest holds. */
export class GzTable {
  private readonly files = new Map<number, GzFile>();
  private empty = 0;

  constructor(
    private readonly cpu: GuestMemory,
    private readonly heap: Pick<GuestHeap, "alloc" | "free" | "zero" | "string">,
  ) {}

  get(pointer: number): GzFile | undefined {
    return this.files.get(pointer);
  }

  add(file: GzFile): number {
    const pointer = this.heap.zero(GZFILE_BYTES);
    if (!pointer) return 0;
    this.files.set(pointer, file);
    return pointer;
  }

  remove(pointer: number): void {
    const file = this.files.get(pointer);
    if (!file) return;
    this.files.delete(pointer);
    if (file.message) this.heap.free(file.message.pointer);
    this.heap.free(pointer);
  }

  failure(file: GzFile): Failure | undefined {
    return file.reader?.failure ?? file.writer?.failure;
  }

  /** The text gzerror returns, kept allocated until the message changes. */
  message(file: GzFile): number {
    const failure = this.failure(file);
    if (!failure) return (this.empty ||= this.heap.string(""));
    const text =
      failure.code === ZCode.MemError ? NO_MEMORY_TEXT : `${file.path}: ${failure.message}`;
    if (file.message?.text === text) return file.message.pointer;
    if (file.message) this.heap.free(file.message.pointer);
    file.message = { text, pointer: this.heap.string(text) };
    return file.message.pointer;
  }

  writeCode(pointer: number, file: GzFile): void {
    if (pointer) write32(this.cpu, pointer, this.failure(file)?.code ?? ZCode.Ok);
  }
}
