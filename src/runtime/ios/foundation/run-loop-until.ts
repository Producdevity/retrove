import type { HostResult } from "../objc/host";
import { RunLoopMode } from "./ports";
import { RunLoopResult, type RunLoopSources, type WaitResult } from "./run-loop-sources";

/** -[NSRunLoop run] and runUntilDate: go on after CFRunLoopStop, until the date or without sources. */
export async function runLoopUntil(
  sources: RunLoopSources,
  thread: number,
  loop: number,
  deadline: number,
): Promise<HostResult> {
  let result: WaitResult;
  do
    result = await sources.run(thread, loop, () => ({
      loop,
      mode: RunLoopMode.Default,
      deadline,
      once: false,
    }));
  while (result === RunLoopResult.Stopped);
  return typeof result === "number" ? undefined : result;
}
