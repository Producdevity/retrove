import { write32 } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import type { GuestImport } from "../guest-imports";
import { Open } from "./constants";
import { Errno } from "./errno";
import type { FileSystem } from "./file-system";
import type { DescriptorDevice, OpenFile, TransferResult } from "./types";

/** What Darwin lets a pipe hold before writers wait. */
const PIPE_BYTES = 65536;

interface PipeState {
  readonly chunks: Uint8Array[];
  held: number;
  readerOpen: boolean;
  writerOpen: boolean;
}

/** One end of a pipe: reads wait for data or the last writer, writes for room or no reader. */
export class PipeEnd implements DescriptorDevice {
  private closed = false;
  file: OpenFile | undefined;
  constructor(
    private readonly fs: FileSystem,
    private readonly pipe: PipeState,
    private readonly reads: boolean,
  ) {}

  readable(): boolean {
    return this.reads && (this.pipe.held > 0 || !this.pipe.writerOpen);
  }
  writable(): boolean {
    return !this.reads && (this.pipe.held < PIPE_BYTES || !this.pipe.readerOpen);
  }
  read(pointer: number, count: number): TransferResult {
    if (!this.reads) return this.fail(Errno.BadDescriptor);
    if (!count) return 0;
    return this.transfer(() => {
      if (this.pipe.held) return this.take(pointer, count);
      return this.pipe.writerOpen ? undefined : 0;
    });
  }
  write(pointer: number, count: number): TransferResult {
    if (this.reads) return this.fail(Errno.BadDescriptor);
    let done = 0;
    return this.transfer(() => {
      if (!this.pipe.readerOpen) return this.fail(Errno.BrokenPipe);
      done += this.put(pointer + done, count - done);
      if (done === count) return done;
      return this.file?.nonblocking && done ? done : undefined;
    });
  }
  close(): void {
    this.closed = true;
    if (this.reads) this.pipe.readerOpen = false;
    else this.pipe.writerOpen = false;
  }
  private fail(code: number): number {
    this.fs.setErrno(code);
    return -1;
  }
  private transfer(poll: () => number | undefined): TransferResult {
    const immediate = poll();
    if (immediate !== undefined) return immediate;
    if (this.file?.nonblocking) return this.fail(Errno.WouldBlock);
    return { wait: () => (this.closed ? this.fail(Errno.BadDescriptor) : poll()) };
  }
  private take(pointer: number, count: number): number {
    const { chunks } = this.pipe;
    let done = 0;
    while (done < count) {
      const chunk = chunks[0];
      if (!chunk) break;
      const part = chunk.subarray(0, count - done);
      this.fs.cpu.write(pointer + done, part);
      done += part.length;
      this.pipe.held -= part.length;
      if (part.length === chunk.length) chunks.shift();
      else chunks[0] = chunk.subarray(part.length);
    }
    return done;
  }
  private put(pointer: number, count: number): number {
    const size = Math.min(count, PIPE_BYTES - this.pipe.held);
    if (size) this.pipe.chunks.push(this.fs.cpu.read(pointer, size).slice());
    this.pipe.held += size;
    return size;
  }
}

export function pipeImports(fs: FileSystem): Record<string, GuestImport> {
  return {
    _pipe: fs.checked((a) => {
      const pipe: PipeState = { chunks: [], held: 0, readerOpen: true, writerOpen: true };
      for (const reads of [true, false]) {
        const device = new PipeEnd(fs, pipe, reads),
          fd = fs.allocateDescriptor();
        const mode = reads ? Open.ReadOnly : Open.WriteOnly;
        device.file = { device, mode, offset: 0, append: false };
        fs.fds.set(fd, device.file);
        write32(fs.cpu, a(0) + (reads ? 0 : WORD_BYTES), fd);
      }
      return 0;
    }),
  };
}
