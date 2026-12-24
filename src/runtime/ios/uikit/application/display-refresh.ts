const REFRESH_HERTZ = 60;
const MILLISECONDS_PER_SECOND = 1000;
export const DISPLAY_INTERVAL_MS = MILLISECONDS_PER_SECOND / REFRESH_HERTZ;
export interface VisibilitySource extends EventTarget {
  readonly hidden: boolean;
}
export interface DisplayRefreshes {
  /** The time of the next refresh, or of a change of the page's visibility before it. One wait at a time. */
  readonly next: () => Promise<number>;
  readonly close: () => void;
}
interface Wait {
  readonly resolve: (time: number) => void;
  readonly reject: (reason: unknown) => void;
}
/** Waits for one display refresh after another, with the same callbacks and listeners for all. */
export function displayRefreshes(
  signal?: AbortSignal,
  visibility?: VisibilitySource,
): DisplayRefreshes {
  let wait: Wait | undefined;
  let frame: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Ends the wait and takes back what is still requested for it. */
  const take = (): Wait | undefined => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
    const ended = wait;
    frame = timer = wait = undefined;
    return ended;
  };
  const finish = (time: number): void => {
    frame = undefined;
    take()?.resolve(time);
  };
  const changed = (): void => take()?.resolve(performance.now());
  const abort = (): void => take()?.reject(signal?.reason);
  const begin = (resolve: Wait["resolve"], reject: Wait["reject"]): void => {
    wait = { resolve, reject };
    if (visibility?.hidden) return;
    if (typeof requestAnimationFrame === "function") frame = requestAnimationFrame(finish);
    else timer = setTimeout(changed, DISPLAY_INTERVAL_MS);
  };
  signal?.addEventListener("abort", abort);
  visibility?.addEventListener("visibilitychange", changed);
  return {
    next() {
      signal?.throwIfAborted();
      if (wait) throw new Error("A display refresh is awaited already.");
      return new Promise(begin);
    },
    close() {
      take();
      signal?.removeEventListener("abort", abort);
      visibility?.removeEventListener("visibilitychange", changed);
    },
  };
}
const MINIMUM_WORKER_SLICE_MS = 8;
const MAIN_THREAD_RESERVE_MS = 2;
/** The time up to which other threads can run without delaying the frame after a refresh. */
export const threadsUntil = (refreshTime: number): number =>
  refreshTime + DISPLAY_INTERVAL_MS - MAIN_THREAD_RESERVE_MS;
export function workerSliceMs(refreshTime: number, now: number): number {
  return Math.max(MINIMUM_WORKER_SLICE_MS, threadsUntil(refreshTime) - now);
}
