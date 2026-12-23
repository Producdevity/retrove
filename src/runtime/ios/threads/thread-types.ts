import type { GuestCPU } from "../../cpu/cpu";
import type { MemoryAccess } from "../../cpu/translation/runner";
import type { RemoteThread } from "../../cpu/worker/remote-thread";
import type { GuestLandingPad } from "../../cxx/landing-pad";
import type { Heap } from "../../memory/guest-memory";

/** pthread and Mach return codes the thread imports report. */
export const ThreadError = {
  Permission: 1,
  NoSuchThread: 3,
  Deadlock: 11,
  Busy: 16,
  Invalid: 22,
  Again: 35,
  TimedOut: 60,
} as const;
/** PTHREAD_PROCESS_SHARED and PTHREAD_PROCESS_PRIVATE. */
export const ProcessShared = { Shared: 1, Private: 2 } as const;
export const KernReturn = {
  InvalidArgument: 4,
  Aborted: 14,
  Terminated: 37,
  NotWaiting: 48,
  TimedOut: 49,
} as const;
export const MAIN_THREAD = 1;

/** Polls a blocked guest call: undefined while it still waits, otherwise the value for r0. */
export interface WaitPoll {
  (): unknown;
  /** The performance.now() time the wait ends at, if nothing else ends it before. */
  readonly until?: number;
  /** Ends the wait early, as a signal or thread_abort does; its value goes into r0, and errno is EINTR. */
  readonly interrupted?: () => unknown;
}
/** A host result that blocks the calling guest thread until `wait` returns a value. */
export interface ThreadWait {
  readonly wait: WaitPoll;
}
export interface StepExit {
  readonly done: true;
  readonly value: number;
  /** Whether the thread ends, and not only the function that ran. */
  readonly exits?: boolean;
}
export interface StepContinue {
  readonly done?: false;
  readonly pc: number;
  readonly wait?: WaitPoll | undefined;
  readonly budget?: boolean;
  readonly unwind?: GuestLandingPad;
}
/** Where one CPU slice of a guest thread stopped. */
export type StepResult = StepExit | StepContinue;
export type Step = (pc: number) => StepResult | Promise<StepResult>;
/** Starts the handler that catches a fault at `pc`, or throws. */
export type FaultStep = (pc: number, fault: MemoryAccess) => StepResult | Promise<StepResult>;
/** Runs guest code at `entry` on the current thread's stack. */
export type NestedCall = (entry: number, args: number[]) => Promise<unknown>;

export type ThreadCpu = Pick<
  GuestCPU,
  | "read"
  | "write"
  | "protect"
  | "getReg"
  | "setReg"
  | "cpsr"
  | "leaveBlock"
  | "saveState"
  | "restoreState"
  | "freeState"
  | "compareExchange32"
  | "store32"
  | "workers"
  | "threadPointer"
  | "readVfp"
  | "writeVfp"
>;
export type ThreadHeap = Pick<Heap, "zero" | "alloc" | "free">;

/** Memory a stack grows down in, from its end to its lowest address. */
export interface StackMemory {
  readonly address: number;
  readonly size: number;
}
/** Whether a stack pointer lies in `stack`; that of an empty stack is its end. */
export function onStack({ address, size }: StackMemory, sp: number): boolean {
  const offset = sp - address;
  return offset > 0 && offset <= size;
}
/** A host call that runs a guest function: what it waits for once that returned, and what it runs in. */
export interface OuterCall {
  wait: WaitPoll | undefined;
  readonly between: boolean;
  readonly caller: OuterCall | undefined;
}
/** The application's main thread: it runs on the CPU the runtime drives. */
export interface GuestThread {
  readonly id: number;
  readonly tls: Map<number, number>;
  readonly stackBottom: number;
  /** The stack sigaltstack gave its signal handlers. */
  signalStack: StackMemory | undefined;
  /** The thread's pthread_t; zero once its memory is freed. */
  pointer: number;
  /** What the thread waits for in a host call. */
  wait: WaitPoll | undefined;
  /** Whether the thread stands between two instructions while others run. */
  between: boolean;
  /** The innermost host call that runs a guest function on the thread. */
  caller: OuterCall | undefined;
}
/** A thread the guest created; it runs on the cooperative scheduler or an execution worker. */
export interface SpawnedThread extends GuestThread {
  pc: number;
  readonly args: readonly number[];
  stack: number;
  readonly sp: number;
  /** Bytes of the stack, whether Retrove allocated it or the guest supplied it. */
  readonly stackBytes: number;
  /** False when the guest passed its own stack through pthread_attr_setstack. */
  readonly ownsStack: boolean;
  /** Whether it goes before the others and keeps its turn for longer, as Core Audio's threads do. */
  readonly urgent: boolean;
  /** Whether it has its turn, in its own code or in a host call's. */
  running: boolean;
  /** The wait that did not end by its `until`. */
  overdue: WaitPoll | undefined;
  done: boolean;
  detached: boolean;
  joining?: boolean;
  readonly onExit: ((value: number) => unknown) | undefined;
  remote?: RemoteThread | undefined;
  /** CPU registers between the thread's turns. */
  state: unknown;
  resume: number | undefined;
  value?: number;
}

/** The value a poll produced, as it goes into r0. */
export function registerValue(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}
/** The poll's value when it is ready at once, otherwise the poll as a wait; see `WaitPoll`. */
export function asWait<T>(poll: () => T | undefined, interrupted?: () => unknown): T | ThreadWait {
  const value = poll();
  if (value !== undefined) return value;
  return { wait: interrupted ? Object.assign(poll, { interrupted }) : poll };
}
