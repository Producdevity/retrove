import { Gauge, gauges } from "../../diagnostics/gauges";
import { GuestLayout } from "../../memory/guest-layout";
import { read32, write32 } from "../../memory/guest-memory";
import {
  MAIN_THREAD,
  onStack,
  type GuestThread,
  type SpawnedThread,
  type ThreadCpu,
  type ThreadHeap,
} from "./thread-types";

/** Darwin's PTHREAD_KEYS_MAX; each thread mirrors its values in a guest table for the ARM getter. */
export const TLS_KEYS = 512;
const WORD_BYTES = 4;
/**
 * Words around the address that is the thread's pthread_t: its signal mask, which setjmp keeps, and
 * the SJLJ context chain before it, then its id, Darwin's `__cleanup_stack`, which the macros of
 * pthread_cleanup_push write in place, the TLS table the ARM getter reads and errno.
 */
const SelfOffset = { Mask: -8, Unwind: -4, Id: 0, Cleanup: 4, Keys: 8, Errno: 12 } as const;
const Block = { Bytes: 24, Self: 8 } as const;
/** A `__darwin_pthread_handler_rec`. */
const Cleanup = { Routine: 0, Argument: 4, Next: 8 } as const;
const DEFAULT_STACK_BYTES = 524_288;
const STACK_POINTER = 13;
const STACK_TOP_RESERVE = 16;
const MAX_START_ARGUMENTS = 4;

export interface SpawnOptions {
  readonly size?: number;
  readonly detached?: boolean;
  readonly urgent?: boolean;
  /** Lowest address of a guest-supplied stack of `size` bytes. */
  readonly stackAddress?: number;
  /** Keeps a worker from running it until the thread is suspended. */
  readonly suspended?: boolean;
}
export interface StackBounds {
  /** Highest address of the stack, where it starts to grow down. */
  readonly top: number;
  readonly bytes: number;
}

/** The main thread, the threads the guest created and the one whose registers the CPU holds. */
export class ThreadTable {
  readonly workers = new Map<number, SpawnedThread>();
  /** TLS keys and their destructors. */
  readonly keys = new Map<number, number>();
  readonly main: GuestThread;
  current: GuestThread;
  started: ((thread: number, creator: number) => void) | undefined;
  #nextId = MAIN_THREAD + 1;
  /** The threads by their pthread_t. */
  readonly #named = new Map<number, GuestThread>();
  constructor(
    private readonly cpu: ThreadCpu,
    private readonly heap: ThreadHeap,
    private readonly returnAddress: number,
  ) {
    gauges.read(
      Gauge.GuestThreads,
      () => 1 + [...this.workers.values()].filter((t) => !t.done).length,
    );
    this.main = {
      id: MAIN_THREAD,
      tls: new Map(),
      stackBottom: GuestLayout.StackBottom,
      signalStack: undefined,
      pointer: this.#threadPointer(MAIN_THREAD),
      wait: undefined,
      between: false,
      caller: undefined,
    };
    if (!this.main.pointer) throw Error("Guest heap exhausted initializing the main thread");
    cpu.threadPointer = this.main.pointer;
    this.current = this.main;
    this.#named.set(this.main.pointer, this.main);
  }
  /** The thread a pthread_t names, until it is joined. */
  named(pointer: number): GuestThread | undefined {
    return this.#named.get(pointer);
  }
  /** The spawned thread a pthread_t names. */
  worker(pointer: number): SpawnedThread | undefined {
    const thread = this.#named.get(pointer);
    return thread && this.workers.get(thread.id);
  }
  errno(thread = this.current): number {
    return thread.pointer + SelfOffset.Errno;
  }
  /** Takes the cleanup handlers the current thread pushed and did not pop, the last one first. */
  *cleanups(): Generator<readonly [routine: number, argument: number]> {
    const top = this.current.pointer + SelfOffset.Cleanup;
    for (let record; (record = read32(this.cpu, top));) {
      write32(this.cpu, top, read32(this.cpu, record + Cleanup.Next));
      yield [
        read32(this.cpu, record + Cleanup.Routine),
        read32(this.cpu, record + Cleanup.Argument),
      ];
    }
  }
  #threadPointer(id: number): number {
    const base = this.heap.zero(Block.Bytes),
      keys = base && this.heap.zero(TLS_KEYS * WORD_BYTES);
    if (!keys) {
      if (base) this.heap.free(base);
      return 0;
    }
    const pointer = base + Block.Self;
    write32(this.cpu, pointer + SelfOffset.Id, id);
    write32(this.cpu, pointer + SelfOffset.Keys, keys);
    return pointer;
  }
  /** Whether `id` names the main thread or a live guest-created one. */
  exists(id: number): boolean {
    return this.find(id) !== undefined;
  }
  /** The thread with the id, until it is joined. */
  find(id: number): GuestThread | undefined {
    return id === MAIN_THREAD ? this.main : this.workers.get(id);
  }
  /** Whether a guest-created thread is still running and may yet post work to the main thread. */
  get running(): boolean {
    return this.workers.size > 0;
  }
  /** Whether the guest ever created a thread; Darwin never resets this. */
  get threaded(): boolean {
    return this.#nextId > MAIN_THREAD + 1;
  }
  stackBounds(id: number): StackBounds | undefined {
    if (id === MAIN_THREAD)
      return { top: GuestLayout.StackTop, bytes: GuestLayout.StackTop - GuestLayout.StackBottom };
    const thread = this.workers.get(id);
    return thread && { top: thread.sp + STACK_TOP_RESERVE, bytes: thread.stackBytes };
  }
  /** The lowest address of the stack the current thread, whose registers the CPU holds, runs on. */
  get stackBottom(): number {
    const { signalStack, stackBottom } = this.current;
    return signalStack && onStack(signalStack, this.cpu.getReg(STACK_POINTER))
      ? signalStack.address
      : stackBottom;
  }
  /**
   * Whether a jump to a frame with stack pointer `target` leaves the function the current thread
   * entered at `entered`. Handlers run on another stack than the code they interrupt, wherever
   * that lies in memory, so only addresses on one stack tell which frame is older.
   */
  leaves(entered: number, target: number): boolean {
    const own = this.#onOwnStack(target);
    return own === this.#onOwnStack(entered) ? target > entered : own;
  }
  #onOwnStack(sp: number): boolean {
    const { id, signalStack } = this.current,
      bounds = this.stackBounds(id);
    if (!bounds || (signalStack && onStack(signalStack, sp))) return false;
    return onStack({ address: bounds.top - bounds.bytes, size: bounds.bytes }, sp);
  }
  setMask(thread: GuestThread, mask: number): void {
    write32(this.cpu, thread.pointer + SelfOffset.Mask, mask);
  }
  keyTable(thread: GuestThread): number {
    return read32(this.cpu, thread.pointer + SelfOffset.Keys);
  }
  setKeySlot(thread: GuestThread, key: number, value: number): void {
    write32(this.cpu, this.keyTable(thread) + key * WORD_BYTES, value);
  }
  get unwindTop(): number {
    return read32(this.cpu, this.current.pointer + SelfOffset.Unwind);
  }
  set unwindTop(frame: number) {
    write32(this.cpu, this.current.pointer + SelfOffset.Unwind, frame);
  }
  spawn(
    pc: number,
    args: readonly number[],
    options: SpawnOptions,
    onExit?: (value: number) => unknown,
  ): number {
    if (!pc || args.length > MAX_START_ARGUMENTS) return 0;
    const size = options.size || DEFAULT_STACK_BYTES;
    const ownsStack = options.stackAddress === undefined;
    const stack = options.stackAddress ?? this.heap.zero(size);
    if (!stack) return 0;
    const id = this.#nextId++,
      pointer = this.#threadPointer(id);
    if (!pointer) {
      if (ownsStack) this.heap.free(stack);
      return 0;
    }
    const thread: SpawnedThread = {
      id,
      pc,
      pointer,
      args: [...args],
      stack,
      stackBottom: stack,
      signalStack: undefined,
      sp: stack + size - STACK_TOP_RESERVE,
      stackBytes: size,
      ownsStack,
      urgent: Boolean(options.urgent),
      tls: new Map(),
      running: false,
      overdue: undefined,
      done: false,
      detached: Boolean(options.detached),
      onExit,
      state: undefined,
      wait: undefined,
      between: false,
      caller: undefined,
      resume: undefined,
    };
    this.workers.set(id, thread);
    this.#named.set(pointer, thread);
    this.started?.(id, this.current.id);
    const remote = this.cpu.workers;
    // An urgent thread runs host functions, which a worker would only send back.
    if (remote && !thread.urgent) {
      const { sp } = thread,
        returnAddress = this.returnAddress;
      const suspended = Boolean(options.suspended);
      thread.remote = remote.place({
        id,
        pc,
        args: thread.args,
        sp,
        pointer,
        returnAddress,
        suspended,
      });
    }
    return id;
  }
  /** Asks what a thread waits for; undefined while it still does. */
  poll(thread: SpawnedThread): unknown {
    const { wait } = thread,
      outer = this.current,
      asked = performance.now();
    this.current = thread;
    try {
      const value = wait?.();
      if (value !== undefined) thread.wait = undefined;
      else if (wait?.until !== undefined && wait.until <= asked) thread.overdue = wait;
      return value;
    } finally {
      this.current = outer;
    }
  }
  /** Frees the registers and stack of a thread that ended. */
  release(thread: SpawnedThread): void {
    if (thread.state !== undefined) this.cpu.freeState(thread.state);
    if (thread.stack && thread.ownsStack) this.heap.free(thread.stack);
    thread.state = undefined;
    thread.stack = 0;
  }
  /** Frees what is left of the thread; its pthread_t names it no longer. */
  reap(thread: SpawnedThread): void {
    this.release(thread);
    this.workers.delete(thread.id);
    if (!thread.pointer) return;
    this.#named.delete(thread.pointer);
    this.heap.free(this.keyTable(thread));
    this.heap.free(thread.pointer - Block.Self);
    thread.pointer = 0;
  }
  close(): void {
    for (const thread of [...this.workers.values()]) this.reap(thread);
  }
}
