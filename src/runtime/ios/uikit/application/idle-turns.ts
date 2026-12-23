import { nextTask } from "../../../cpu/worker/next-task";
import type { GuestThreads } from "../../objc/runtime-types";
import { threadsUntil } from "./display-refresh";

/** Time in which threads that release each other go on at once, before the page has a turn again. */
const ROUNDS_MS = 4;
type Threads = Pick<GuestThreads, "idle" | "wakesAt" | "remote">;
type Service = (milliseconds: number) => Promise<void> | undefined;
interface Alarm {
  readonly rung: Promise<void>;
  readonly ring: () => void;
  readonly clear: () => void;
}

/** Rings at `at`, or at the page's next turn when that has passed. */
function alarm(at: number): Alarm {
  let ring = (): void => {},
    timer: ReturnType<typeof setTimeout> | undefined;
  const rest = at - performance.now(),
    rung = new Promise<void>((resolve) => {
      ring = resolve;
    });
  if (rest <= 0) void nextTask().then(ring);
  else if (rest < Infinity) timer = setTimeout(ring, Math.ceil(rest));
  return { rung, ring, clear: () => clearTimeout(timer) };
}
/**
 * Waits for the display refresh after the one at `last`. A thread whose wait ends before then
 * gets its turn from `service` at once, not with the next frame.
 */
export function idleUntil(
  refresh: Promise<number>,
  last: number,
  threads: Threads,
  service: Service,
): Promise<number> {
  const end = threadsUntil(last);
  // Workers go on meanwhile, so their threads can still begin to wait.
  return threads.remote || threads.wakesAt() < end
    ? idleTurns(refresh, end, threads, service)
    : refresh;
}
async function idleTurns(
  refresh: Promise<number>,
  end: number,
  threads: Threads,
  service: Service,
): Promise<number> {
  let refreshed = false,
    served: number | undefined;
  const done = refresh.finally(() => {
    refreshed = true;
  });
  done.catch(() => undefined);
  while (performance.now() < end) {
    const wakes = threads.wakesAt(served),
      at = wakes < end ? wakes : Infinity;
    if (at === Infinity && !threads.remote) break;
    const { rung, ring, clear } = alarm(at);
    try {
      await threads.idle(Promise.race([done, rung]), () => {
        if (threads.wakesAt(served) < Math.min(at, end)) ring();
      });
    } finally {
      clear();
    }
    if (refreshed) return done;
    served = performance.now();
    if (served < end) await service(Math.min(ROUNDS_MS, end - served));
  }
  return threads.idle(done);
}
