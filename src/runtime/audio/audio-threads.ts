import type { GuestArguments, HostRepeat } from "../ios/objc/host";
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
type Gate = (
  binding: { readonly name: string; readonly library: string },
  run: (args: GuestArguments) => unknown,
) => number;

/** Each thread is a host function that the guest thread calls until its work ends. */
export function audioThreads(threads: ThreadHost, hostGate: Gate): AudioThreads {
  const running = new Map<number, Running>();
  let serial = 0;
  const wait = (id: number, { work }: Running): HostRepeat => ({
    wait: endingBy(() => {
      const thread = running.get(id);
      return !thread || thread.ended || work.ready() ? id : undefined;
    }, work.until()),
    again: true,
  });
  const loop = async (args: GuestArguments): Promise<number | HostRepeat> => {
    const id = args(0),
      thread = running.get(id);
    if (!thread) return 0;
    if (!thread.ended && thread.work.ready()) await thread.work.run();
    if (!thread.ended) return wait(id, thread);
    running.delete(id);
    return 0;
  };
  return {
    current: threads.funcs._pthread_self,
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

/** Says that a call goes on once `busy` is over, and then starts anew with `first` as its first argument. */
export const onceIdle = (busy: () => boolean, first: number): HostRepeat => ({
  wait: () => (busy() ? undefined : first),
  again: true,
});
