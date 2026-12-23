import { CONTEXT_WORDS, Context } from "../../foundation/core-foundation/allocator";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { CoreMediaSymbols } from "../core-media-symbols";
import { numberIn, textEntries } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { MediaObjects } from "../objects/media-objects";

const MILLISECONDS = 1000;
/** CFAllocatorAllocateCallBack takes the size, a hint and the info pointer. */
const ALLOCATE_INFO_WORD = 2;
/** What CMMemoryPool.h documents for pools without kCMMemoryPoolOption_AgeOutPeriod. */
const DEFAULT_AGE_SECONDS = 0.5;

interface IdleBlock {
  readonly address: number;
  readonly size: number;
  readonly since: number;
}
/** Memory that an allocator hands out again instead of returning it to the heap. */
class RecycledMemory {
  private readonly used = new Map<number, number>();
  private idle: IdleBlock[] = [];
  private closed = false;
  constructor(
    private readonly host: MediaHost,
    private readonly maximumAge: number,
  ) {}
  allocate(size: number): number {
    if (this.closed || !size) return 0;
    this.ageOut();
    const index = this.idle.findLastIndex((block) => block.size === size),
      [recycled] = index < 0 ? [] : this.idle.splice(index, 1),
      address = recycled?.address ?? this.host.heap.alloc(size);
    if (address) this.used.set(address, size);
    return address;
  }
  release(address: number): void {
    const size = this.used.get(address);
    if (size === undefined) return;
    this.used.delete(address);
    if (this.closed) this.host.heap.free(address);
    else this.idle.push({ address, size, since: performance.now() });
    this.ageOut();
  }
  /** Whether the allocator never needs this memory again. */
  get finished(): boolean {
    return this.closed && !this.used.size;
  }
  flush(): void {
    this.keep(() => false);
  }
  /** Blocks in use stay valid; no more are handed out. */
  close(): void {
    this.closed = true;
    this.flush();
  }
  private ageOut(): void {
    const oldest = performance.now() - this.maximumAge * MILLISECONDS;
    this.keep(({ since }) => since >= oldest);
  }
  private keep(stays: (block: IdleBlock) => boolean): void {
    const all = this.idle;
    this.idle = all.filter(stays);
    for (const block of all) if (!this.idle.includes(block)) this.host.heap.free(block.address);
  }
}
interface MemoryPool {
  readonly allocator: number;
  readonly memory: RecycledMemory;
}

/** The CMMemoryPool functions: allocators for large blocks that come and go all the time. */
export function memoryPoolFunctions(host: MediaHost): Record<string, CoreFoundationFunction> {
  const pools = new MediaObjects<MemoryPool>(host, "CMMemoryPool", {
    dispose: async ({ allocator, memory }) => {
      memory.close();
      await host.release(allocator);
    },
    describe: () => "CMMemoryPool",
  });
  const memories = new Map<number, RecycledMemory>();
  let [allocate, deallocate, lastPool] = [0, 0, 0];
  const allocatorFor = (memory: RecycledMemory): number => {
    allocate ||= host.hostGate(
      { name: "CMMemoryPoolAllocate" },
      (a) => memories.get(a(ALLOCATE_INFO_WORD))?.allocate(a(0)) ?? 0,
    );
    deallocate ||= host.hostGate({ name: "CMMemoryPoolDeallocate" }, (a) => {
      memories.get(a(1))?.release(a(0));
      if (memories.get(a(1))?.finished) memories.delete(a(1));
    });
    // The pool's number stands in for the info pointer, which only these two functions read.
    memories.set(++lastPool, memory);
    const context = new Array<number>(CONTEXT_WORDS).fill(0);
    context[Context.Info] = lastPool;
    context[Context.Allocate] = allocate;
    context[Context.Deallocate] = deallocate;
    return host.createAllocator(context);
  };
  return {
    _CMMemoryPoolCreate: (a) => {
      const age = textEntries(host, a(0)).get(CoreMediaSymbols._kCMMemoryPoolOption_AgeOutPeriod),
        memory = new RecycledMemory(host, Number(numberIn(host, age) ?? DEFAULT_AGE_SECONDS));
      return pools.create({ allocator: allocatorFor(memory), memory });
    },
    _CMMemoryPoolGetAllocator: (a) => pools.get(a(0))?.allocator ?? 0,
    _CMMemoryPoolFlush: (a) => pools.get(a(0))?.memory.flush(),
    _CMMemoryPoolInvalidate: (a) => pools.get(a(0))?.memory.close(),
  };
}
