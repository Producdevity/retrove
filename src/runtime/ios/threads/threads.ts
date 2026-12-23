import type { WorkerThreads } from "../../cpu/worker/worker-host";
import { ThreadAttributes } from "./attributes";
import { CooperativeScheduler, type SchedulerTurns } from "./cooperative-scheduler";
import { semaphoreImports } from "./mach-semaphores";
import { attributeAccessImports } from "./pthread-attribute-imports";
import { attributeImports, keyImports, lifecycleImports, threadCreator } from "./pthread-imports";
import { RemoteService, type Connection } from "./remote-service";
import { RwlockAttributes, rwlockImports } from "./rwlock";
import { Scheduling } from "./scheduling";
import { schedulingImports } from "./scheduling-imports";
import { conditionImports, guestMutexes, mutexImports, sleepImports } from "./sync-imports";
import { SyncAttributes } from "./sync-attributes";
import { threadFunctions } from "./thread-code";
import { ThreadControl } from "./thread-control";
import { ThreadExits, type ExitHandler } from "./thread-exit";
import { identityImports } from "./thread-identity-imports";
import { ThreadRegisters } from "./thread-registers";
import { ThreadTable } from "./thread-table";
import { ThreadTurns } from "./thread-turns";
import type { NestedCall, Step, ThreadCpu, ThreadHeap } from "./thread-types";

export type { SchedulerTurns } from "./cooperative-scheduler";
export type { NestedCall, Step, StepResult, ThreadCpu, WaitPoll } from "./thread-types";

export interface ThreadOptions {
  readonly scheduling?: Scheduling;
}
function threadImportFunctions(cpu: ThreadCpu, table: ThreadTable, control: ThreadControl) {
  const attrs = new ThreadAttributes(),
    mutexes = guestMutexes(cpu),
    syncAttributes = new SyncAttributes(),
    rwlockAttributes = new RwlockAttributes(),
    create = threadCreator(cpu, table, attrs);
  return {
    ...attributeImports(cpu, table, attrs),
    ...attributeAccessImports(cpu, attrs),
    ...lifecycleImports(cpu, table, create),
    ...schedulingImports(table, control, create),
    ...identityImports(cpu, table),
    ...keyImports(cpu, table),
    ...mutexImports(table, mutexes, syncAttributes),
    ...syncAttributes.mutexImports(cpu),
    ...syncAttributes.conditionImports(cpu),
    ...conditionImports(cpu, table, mutexes, syncAttributes),
    ...rwlockImports(cpu, table, rwlockAttributes),
    ...rwlockAttributes.imports(cpu),
    ...semaphoreImports(cpu, table),
    ...sleepImports(cpu),
  };
}
export type ThreadFunctions = ReturnType<typeof threadImportFunctions>;

/** pthread, Mach semaphore and sleep imports, and the scheduler of the guest's threads. */
export interface GuestThreads {
  readonly funcs: ThreadFunctions;
  readonly nativeFunctions: Map<string, number>;
  readonly advance: (
    step: Step,
    nested: NestedCall,
    budgetMs?: number,
  ) => Promise<void> | undefined;
  /** Whether `advance` has anything to do. */
  readonly ready: () => boolean;
  readonly schedulerTurns: () => SchedulerTurns;
  /** Execution workers for guest threads; only on shared memory with worker threads on. */
  readonly remote: WorkerThreads | undefined;
  readonly serviceRemote: () => Promise<void>;
  /** Suspends threads and reads their registers for the Mach thread calls. */
  readonly control: ThreadControl;
  connect(connection: Connection): void;
  /**
   * Waits for an idle promise (a display refresh, a timer) while answering worker threads;
   * `served` hears of each round of answers.
   */
  idle<T>(promise: Promise<T>, served?: () => void): Promise<T>;
  /**
   * The performance.now() time from which a guest-created thread can use a turn even if nothing
   * wakes it.
   */
  wakesAt(): number;
  spawnDetached(pc: number, args: readonly number[], onExit?: (value: number) => unknown): number;
  /** Starts a detached thread that goes before the others whenever it can run. */
  spawnUrgent(pc: number, args: readonly number[]): number;
  onExit(handler: ExitHandler): void;
  /** Takes the cleanup handlers the current thread has to call as it exits. */
  cleanups(): Iterable<readonly [routine: number, argument: number]>;
  /** Whether `id` names the main thread or a thread the guest created that is not yet joined. */
  exists(id: number): boolean;
  /** Whether a guest-created thread is still running. */
  running(): boolean;
  /**
   * Has the current thread wait inside a host call while all others go on, until its `wait` is over
   * and nothing suspends it. The main thread cannot: whoever waits on it has to serve the others.
   */
  pause(): Promise<void> | undefined;
  /**
   * When the current thread, which may have `spent` a slice's instructions, should let the others
   * go on; undefined for the main one.
   */
  turnEnds(spent: boolean): number | undefined;
  /** The current thread's top SjLj function context. */
  unwindTop: number;
  /** Tells that an exception left every frame of the current thread up to `stackPointer`. */
  unwound(stackPointer: number): void;
  onUnwind(listener: (stackPointer: number) => void): void;
  /** The lowest address of the stack the current thread runs on. */
  readonly stackBottom: number;
  /** Whether a jump to a frame at `target` leaves the function entered with stack pointer `entered`. */
  leaves(entered: number, target: number): boolean;
  close(): void;
}

export function threadImports(
  cpu: ThreadCpu,
  heap: ThreadHeap,
  returnAddress: number,
  { scheduling = Scheduling.Slices }: ThreadOptions = {},
): GuestThreads {
  const table = new ThreadTable(cpu, heap, returnAddress);
  const nativeFunctions = threadFunctions(cpu, heap);
  const exits = new ThreadExits(table);
  const remote = cpu.workers;
  const unwindListeners: ((stackPointer: number) => void)[] = [];
  const registers = new ThreadRegisters(cpu, table, returnAddress);
  const control = new ThreadControl(cpu, table, registers, remote);
  const funcs = threadImportFunctions(cpu, table, control);
  exits.add((id) => {
    control.forget(id);
  });
  const turns = new ThreadTurns(registers, scheduling);
  const parts = [cpu, table, exits, registers, control, turns] as const;
  const service = new RemoteService(...parts, remote);
  const scheduler = new CooperativeScheduler(...parts, service, scheduling);
  return {
    funcs,
    nativeFunctions,
    advance: scheduler.advance,
    ready: scheduler.ready,
    schedulerTurns: () => ({ ...scheduler.turns }),
    remote,
    control,
    serviceRemote: service.service,
    connect(connection) {
      service.connected = connection;
    },
    idle(promise, served) {
      if (!remote) return promise;
      return remote.idle(promise, served ? () => service.service().then(served) : service.service);
    },
    wakesAt: () => turns.wakesAt([...table.workers.values()].filter((t) => !control.holds(t))),
    exists: (id) => table.exists(id),
    running: () => table.running,
    spawnDetached: (pc, args, onExit) => table.spawn(pc, args, { detached: true }, onExit),
    spawnUrgent: (pc, args) => table.spawn(pc, args, { detached: true, urgent: true }),
    onExit(handler) {
      exits.add(handler);
    },
    cleanups: () => table.cleanups(),
    pause() {
      const thread = table.workers.get(table.current.id);
      return thread && turns.pause(thread);
    },
    turnEnds(spent) {
      const thread = table.workers.get(table.current.id);
      return thread && turns.ends(thread, spent);
    },
    unwound(stackPointer) {
      for (const listener of unwindListeners) listener(stackPointer);
    },
    onUnwind(listener) {
      unwindListeners.push(listener);
    },
    get unwindTop() {
      return table.unwindTop;
    },
    set unwindTop(frame: number) {
      table.unwindTop = frame;
    },
    get stackBottom() {
      return table.stackBottom;
    },
    leaves: (entered, target) => table.leaves(entered, target),
    close() {
      remote?.close();
      table.close();
    },
  };
}
