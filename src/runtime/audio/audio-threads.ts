import type { GuestArguments, HostRepeat, HostWait } from "../ios/objc/host";
import { endingBy } from "../ios/threads/timed-wait";

/** What a thread of the audio system does, again and again. */
export interface AudioWork {
  /** Whether there is something to do now. */
  ready(): boolean;
  /** The performance.now() time by which to look again, whatever else goes on. */
  until(): number;
  run(): Promise<void>;
}
export interface AudioThread {
  /** Lets the thread end once it has done what it is at. */
  end(): void;
}
/** Core Audio calls the app on threads of its own, so a callback that waits holds up nobody else. */
export interface AudioThreads {
  /** The id of the calling thread. */
  current(): number;
  /** Starts a thread; undefined when there is no memory for it. */
  start(work: AudioWork): AudioThread | undefined;
}
interface Running {
  readonly work: AudioWork;
  ended: boolean;
}
interface ThreadHost {
  spawnUrgent(pc: number, args: readonly number[]): number;
  readonly funcs: { readonly _pthread_self: () => number };
}
/** Empties what the thread autoreleased; a promise only when something waits. */
type Drain = (thread: number) => Promise<void> | undefined;
type Gate = (
  binding: { readonly name: string; readonly library: string },
  run: (args: GuestArguments) => unknown,
) => number;

/** Each thread is a host function that the guest thread calls until its work ends. */
export function audioThreads(threads: ThreadHost, hostGate: Gate, drain: Drain): AudioThreads {
  const running = new Map<number, Running>();
  let serial = 0;
  const wait = (id: number, { work }: Running): HostRepeat => ({
    wait: endingBy(() => {
      const thread = running.get(id);
      return !thread || thread.ended || work.ready() ? id : undefined;
    }, work.until()),
    again: true,
  });
  const { _pthread_self: current } = threads.funcs;
  /** The app expects a pool around each callback, as there is one on the system's own threads. */
  const run = async ({ work }: Running): Promise<void> => {
    const self = current();
    try {
      await work.run();
    } finally {
      const draining = drain(self);
      if (draining) await draining;
    }
  };
  const loop = async (args: GuestArguments): Promise<number | HostRepeat> => {
    const id = args(0),
      thread = running.get(id);
    if (!thread) return 0;
    if (!thread.ended && thread.work.ready()) await run(thread);
    if (!thread.ended) return wait(id, thread);
    running.delete(id);
    return 0;
  };
  return {
    current,
    start(work) {
      const id = ++serial,
        thread: Running = { work, ended: false },
        entry = hostGate({ name: "audio thread", library: "AudioToolbox" }, loop);
      running.set(id, thread);
      if (!threads.spawnUrgent(entry, [id])) {
        running.delete(id);
        return undefined;
      }
      return {
        end() {
          thread.ended = true;
        },
      };
    },
  };
}

/** How long a call that ends callbacks waits for one that runs, which may itself wait for the caller. */
export const CALLBACK_WAIT_MS = 100;
/** Goes on with `value` once `busy` is over, or at the performance.now() time `until`. */
export const onceIdle = (busy: () => boolean, until: number, value: number): HostWait => ({
  wait: endingBy(() => (busy() && performance.now() < until ? undefined : value), until),
});
