import { Heap, read32, readString, write32 } from "../../memory/guest-memory";
import type { GuestImport } from "../libc/guest-imports";
import { BlockField, BlockFlag } from "./block-runtime";
import { dispatchImports, type DispatchCpu } from "./dispatch";

const PAGE_BYTES = 4096;
const BLOCK_BYTES = 20;
const FUNCTION_BASE = 0x8000_0000;
const FUNCTION_STRIDE = 4;
const STACK_TOP = 0x3f_0000;
const REGISTERS = 16;
const STACK_REGISTER = 13;
export const MAIN_THREAD_ID = 1;

export interface WorkerJob {
  readonly id: number;
  readonly fn: number;
  readonly args: readonly number[];
  readonly onExit: () => Promise<void>;
}
export interface RecordedCall {
  readonly fn: number;
  readonly args: number[];
  readonly thread: number;
}
type GuestBody = (...args: number[]) => unknown;

function guestMemory(): DispatchCpu {
  const pages = new Map<number, Uint8Array>();
  const page = (index: number): Uint8Array => {
    let found = pages.get(index);
    if (!found) pages.set(index, (found = new Uint8Array(PAGE_BYTES)));
    return found;
  };
  const registers = new Array<number>(REGISTERS).fill(0);
  registers[STACK_REGISTER] = STACK_TOP;
  return {
    read: (address, size) => {
      const out = new Uint8Array(size);
      for (let i = 0; i < size; i++)
        out[i] = page(Math.floor((address + i) / PAGE_BYTES))[(address + i) % PAGE_BYTES] ?? 0;
      return out;
    },
    write: (address, data) => {
      data.forEach((value, i) => {
        const at = address + i;
        page(Math.floor(at / PAGE_BYTES)).fill(value, at % PAGE_BYTES, (at % PAGE_BYTES) + 1);
      });
    },
    getReg: (register) => registers[register] ?? 0,
    setReg: (register, value) => {
      registers[register] = value;
    },
  };
}

/** Fake threads and a host-side table of guest functions, which `nested` calls into. */
function guestExecution() {
  const state = {
    current: MAIN_THREAD_ID,
    nextThread: MAIN_THREAD_ID,
    nextFunction: FUNCTION_BASE,
  };
  const workers: WorkerJob[] = [];
  const calls: RecordedCall[] = [];
  const functions = new Map<number, GuestBody>();
  const nested = async (fn: number, args: number[]): Promise<number> => {
    calls.push({ fn, args, thread: state.current });
    const result = functions.get(fn)?.(...args);
    return typeof result === "number" ? result : 0;
  };
  const threads = {
    funcs: {
      _pthread_self: () => state.current,
      _pthread_main_np: () => Number(state.current === MAIN_THREAD_ID),
    },
    stackBottom: 0,
    spawnDetached: (fn: number, args: number[], onExit: () => Promise<void>) => {
      const id = ++state.nextThread;
      workers.push({ id, fn, args, onExit });
      return id;
    },
  };
  const guestFunction = (body: GuestBody = () => 0): number => {
    const address = state.nextFunction;
    state.nextFunction += FUNCTION_STRIDE;
    functions.set(address, body);
    return address;
  };
  return { state, workers, calls, nested, threads, guestFunction };
}

/** A guest with a heap, fake threads and the dispatch imports. */
export function dispatchHarness() {
  const cpu = guestMemory();
  const heap = new Heap({ ...cpu, map: () => undefined });
  const { state, workers, calls, nested, threads, guestFunction } = guestExecution();
  const dispatch = dispatchImports(cpu, heap, threads, nested, {
    blockClasses: new Map(),
    retainObject: (pointer) => pointer,
    releaseObject: () => undefined,
  });
  /** A global block, which needs no copying, whose invoke function is `body`. */
  const block = (body: GuestBody = () => 0): number => {
    const address = heap.zero(BLOCK_BYTES);
    write32(cpu, address + BlockField.Flags, BlockFlag.Global);
    write32(cpu, address + BlockField.Invoke, guestFunction(body));
    return address;
  };
  const call = (name: string, ...args: number[]): ReturnType<GuestImport> => {
    const fn = dispatch.funcs[name];
    if (!fn) throw new Error(`Missing import ${name}`);
    return fn((index) => args[index] ?? 0);
  };
  const onThread = async <T>(id: number, body: () => Promise<T> | T): Promise<T> => {
    const previous = state.current;
    state.current = id;
    try {
      return await body();
    } finally {
      state.current = previous;
    }
  };
  /** Runs a spawned worker to completion on its own thread. */
  const runWorker = async (index = 0): Promise<WorkerJob> => {
    const [job] = workers.splice(index, 1);
    if (!job) throw new Error("No worker thread to run");
    await onThread(job.id, async () => {
      await nested(job.fn, [...job.args]);
      await job.onExit();
    });
    return job;
  };
  return {
    cpu,
    heap,
    dispatch,
    workers,
    calls,
    call,
    block,
    guestFunction,
    runWorker,
    onThread,
    string: (text: string): number => heap.string(text),
    read: (address: number): number => read32(cpu, address),
    text: (address: number): string => readString(cpu, address),
    mainQueue: (): number => dispatch.data.get("__dispatch_main_q") ?? 0,
    data: (name: string): number => dispatch.data.get(name) ?? 0,
    globalQueue: (): number => Number(call("_dispatch_get_global_queue", 0, 0)),
  };
}

/** The poll of a call that blocked its thread. */
export function waitPoll(result: unknown): () => unknown {
  if (
    typeof result === "object" &&
    result &&
    "wait" in result &&
    typeof result.wait === "function"
  ) {
    const poll = result.wait;
    return () => {
      const value: unknown = Reflect.apply(poll, result, []);
      return value;
    };
  }
  throw new Error("The call did not block");
}
