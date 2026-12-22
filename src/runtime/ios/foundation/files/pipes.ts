import type { FileHandles } from "./file-handles";
import type { HostFiles } from "./host-files";

const PIPE = "NSPipe";
const PIPE_ENDS = 2;
const WORD = Uint32Array.BYTES_PER_ELEMENT;

export function installPipes(files: HostFiles, handles: FileHandles): void {
  const { host } = files;
  const pipes = new Map<number, { readonly reading: number; readonly writing: number }>();
  host.hostClass(PIPE, "NSObject");
  const initialize = async (self: number): Promise<number> => {
    const ends = host.heap.zero(PIPE_ENDS * WORD);
    try {
      if ((await files.invoke("_pipe", ends)) < 0) {
        await host.release(self);
        return 0;
      }
      const handle = (at: number) =>
        handles.adopt(host.alloc(files.className("NSFileHandle")), host.read(at), true);
      pipes.set(self, { reading: handle(ends), writing: handle(ends + WORD) });
      return self;
    } finally {
      host.heap.free(ends);
    }
  };
  host.method(PIPE, false, "init", initialize);
  host.method(PIPE, true, "pipe", async (cls) => {
    const made = await initialize(host.alloc(cls));
    return made && host.autorelease(made);
  });
  host.method(PIPE, false, "fileHandleForReading", (self) => pipes.get(self)?.reading ?? 0);
  host.method(PIPE, false, "fileHandleForWriting", (self) => pipes.get(self)?.writing ?? 0);
  host.method(PIPE, false, "dealloc", async (self) => {
    const pipe = pipes.get(self);
    pipes.delete(self);
    if (pipe) for (const handle of [pipe.reading, pipe.writing]) await host.release(handle);
    host.destroy(self);
  });
}
