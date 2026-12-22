import { BLOCK_INVOKE_OFFSET } from "../host/constants";
import type { FileHandles } from "./file-handles";
import type { HostFiles } from "./host-files";

const CLASS = "NSFileHandle";
type Direction = "readable" | "writable";
interface Watch {
  readonly handle: number;
  readonly direction: Direction;
  readonly block: number;
  active: boolean;
}

/** Runs readability and writability handlers on a thread of their own whenever the handle is ready. */
export class HandleWatches {
  private readonly watches = new Map<string, Watch>();
  private readonly waiting = new Map<number, Watch>();
  private gate = 0;
  private next = 1;
  constructor(
    private readonly files: HostFiles,
    private readonly handles: FileHandles,
  ) {}

  block(self: number, direction: Direction): number {
    return this.watches.get(`${direction}:${self}`)?.block ?? 0;
  }
  async set(self: number, direction: Direction, block: number): Promise<void> {
    const key = `${direction}:${self}`,
      old = this.watches.get(key),
      { host } = this.files;
    this.watches.delete(key);
    if (old) {
      old.active = false;
      await host.blocks().release(old.block);
    }
    if (!block) return;
    this.handles.descriptor(self);
    const watch: Watch = {
      handle: self,
      direction,
      block: await host.blocks().copy(block),
      active: true,
    };
    this.watches.set(key, watch);
    this.await(watch);
  }
  async clear(self: number): Promise<void> {
    for (const direction of ["readable", "writable"] as const) await this.set(self, direction, 0);
  }
  private spawn(entry: number, args: number[], exited: () => Promise<void>): void {
    if (!this.files.host.threads?.spawnDetached(entry, args, exited))
      throw new Error("NSFileHandle worker allocation failed");
  }
  /** Parks a thread until the handle is ready, then calls the handler and starts over. */
  private await(watch: Watch): void {
    const { host } = this.files;
    this.gate ||= host.hostGate({ name: "NSFileHandle handler", library: "Foundation" }, (args) => {
      const waiting = this.waiting.get(args(0));
      const poll = () =>
        !waiting?.active || this.handles[waiting.direction](waiting.handle) ? 0 : undefined;
      return poll() ?? { wait: poll };
    });
    const token = this.next++;
    this.waiting.set(token, watch);
    this.spawn(this.gate, [token], async () => {
      this.waiting.delete(token);
      if (watch.active) await this.call(watch);
    });
  }
  private async call(watch: Watch): Promise<void> {
    const { host } = this.files;
    const block = await host.blocks().copy(watch.block);
    host.retain(watch.handle);
    this.spawn(host.read(block + BLOCK_INVOKE_OFFSET), [block, watch.handle], async () => {
      await host.blocks().release(block);
      if (watch.active) this.await(watch);
      await host.release(watch.handle);
    });
  }
}

export function installHandleWatches(files: HostFiles, handles: FileHandles): HandleWatches {
  const { host } = files;
  const watches = new HandleWatches(files, handles);
  for (const [getter, setter, direction] of [
    ["readabilityHandler", "setReadabilityHandler:", "readable"],
    ["writeabilityHandler", "setWriteabilityHandler:", "writable"],
  ] as const) {
    host.method(CLASS, false, getter, (self) => watches.block(self, direction));
    host.method(CLASS, false, setter, (self, args) => watches.set(self, direction, args(0)));
  }
  return watches;
}
