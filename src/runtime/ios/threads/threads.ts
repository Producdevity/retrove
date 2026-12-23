import type { WorkerThreads } from "../../cpu/worker/worker-host";
import { ThreadAttributes } from "./attributes";
import { CooperativeScheduler, type SchedulerTurns } from "./cooperative-scheduler";
import { attributeAccessImports } from "./pthread-attribute-imports";
import { attributeImports, keyImports, lifecycleImports } from "./pthread-imports";
import { RemoteService } from "./remote-service";
import { RwlockAttributes, rwlockImports } from "./rwlock";
import { Scheduling } from "./scheduling";
import {
  conditionImports,
  guestMutexes,
  mutexImports,
  semaphoreImports,
  sleepImports,
} from "./sync-imports";
import { SyncAttributes } from "./sync-attributes";
import { threadFunctions } from "./thread-code";
import { ThreadExits, type ExitHandler } from "./thread-exit";
import { identityImports } from "./thread-identity-imports";
import { ThreadTable } from "./thread-table";
import { ThreadTurns } from "./thread-turns";
import type { NestedCall, Step, ThreadCpu, ThreadHeap, WaitPoll } from "./thread-types";

export type { SchedulerTurns } from "./cooperative-scheduler";
export type { NestedCall, Step, StepResult, ThreadCpu, WaitPoll } from "./thread-types";

export interface ThreadOptions {
  readonly scheduling?: Scheduling;
}
function threadImportFunctions(cpu: ThreadCpu, table: ThreadTable) {
  const attrs = new ThreadAttributes(),
    mutexes = guestMutexes(cpu),
    syncAttributes = new SyncAttributes(),
    rwlockAttributes = new RwlockAttributes();
  return {
    ...attributeImports(cpu, table, attrs),
    ...attributeAccessImports(cpu, attrs),
    ...lifecycleImports(cpu, table, attrs),
    ...identityImports(cpu, table),
    ...keyImports(cpu, table),
    ...mutexImports(table, mutexes, syncAttributes),
    ...syncAttributes.mutexImports(cpu),
    ...syncAttributes.conditionImports(cpu),
    ...conditionImports(cpu, table, mutexes, syncAttributes),
    ...rwlockImports(cpu, table, rwlockAttributes),
    ...rwlockAttributes.imports(cpu),
    ...semaphoreImports(cpu),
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
  readonly schedulerTurns: () => SchedulerTurns;
  /** Execution workers for guest threads; only on shared memory with worker threads on. */
  readonly remote: WorkerThreads | undefined;
  readonly serviceRemote: () => Promise<void>;
  connect(step: Step, nested: NestedCall): void;
  /**
   * Waits for an idle promise (a display refresh, a timer) while answering worker threads;
   * `served` hears of each round of answers.
   */
  idle<T>(promise: Promise<T>, served?: () => void): Promise<T>;
  /**
   * The performance.now() time from which a guest-created thread can use a turn even if nothing
   * wakes it. A wait that was to end by `served`, the time of the last turns, has something else
   * to wait for.
   */
  wakesAt(served?: number): number;
  spawnDetached(pc: number, args: readonly number[], onExit?: (value: number) => unknown): number;
  onExit(handler: ExitHandler): void;
  /** Whether `id` names the main thread or a thread the guest created that is not yet joined. */
  exists(id: number): boolean;
  /** Whether a guest-created thread is still running. */
  running(): boolean;
  /**
   * Has the current thread wait inside a host call while all others go on, and resolves with what
   * `wait` gave. The main thread cannot: whoever waits on it has to serve the others.
   */
  pause(wait: WaitPoll): Promise<unknown> | undefined;
  /** The current thread's top SjLj function context. */
  unwindTop: number;
  /** Tells that an exception left every frame of the current thread up to `stackPointer`. */
  unwound(stackPointer: number): void;
  onUnwind(listener: (stackPointer: number) => void): void;
  readonly stackBottom: number;
  close(): void;
}

export function threadImports(
  cpu: ThreadCpu,
  heap: ThreadHeap,
  returnAddress: number,
  { scheduling = Scheduling.Slices }: ThreadOptions = {},
): GuestThreads {
  const table = new ThreadTable(cpu, heap, returnAddress);
  const funcs = threadImportFunctions(cpu, table);
  const nativeFunctions = threadFunctions(cpu, heap);
  const exits = new ThreadExits(table);
  const remote = cpu.workers,
    turns = new ThreadTurns(cpu),
    unwindListeners: ((stackPointer: number) => void)[] = [];
  const service = new RemoteService(cpu, table, exits, remote, turns);
  const scheduler = new CooperativeScheduler(
    ...([cpu, table, exits, service, turns, returnAddress, scheduling] as const),
  );
  return {
    funcs,
    nativeFunctions,
    advance: scheduler.advance,
    schedulerTurns: () => ({ ...scheduler.turns }),
    remote,
    serviceRemote: service.service,
    connect(step, nested) {
      service.connected = { step, nested };
    },
    idle(promise, served) {
      if (!remote) return promise;
      return remote.idle(promise, served ? () => service.service().then(served) : service.service);
    },
    wakesAt(served = -Infinity) {
      let earliest = Infinity;
      for (const t of table.workers.values()) {
        const wait = turns.waiting(t);
        if (!wait && !t.done && !t.remote) return 0;
        const until = wait?.until ?? Infinity;
        if (until > served && until < earliest) earliest = until;
      }
      return earliest;
    },
    exists: (id) => table.exists(id),
    running: () => table.running,
    spawnDetached: (pc, args, onExit) => table.spawn(pc, args, { detached: true }, onExit),
    onExit(handler) {
      exits.add(handler);
    },
    pause(wait) {
      const thread = table.workers.get(table.current.id);
      return thread && turns.pause(thread, wait);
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
      return table.current.stackBottom;
    },
    close() {
      remote?.close();
      table.close();
    },
  };
}
