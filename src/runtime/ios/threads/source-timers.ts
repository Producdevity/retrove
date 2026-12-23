import { TIME_FOREVER } from "./delayed-blocks";
import { isSource, type DispatchContext } from "./dispatch-context";
import { SourceType, type DispatchSource } from "./dispatch-source";
import type { Sources } from "./dispatch-sources";

/** Timer sources for host objects that decide when an app's source fires. */
export interface SourceTimers {
  /** Whether the handle is a timer source that was not cancelled. */
  readonly isTimer: (handle: number) => boolean;
  readonly retain: (handle: number) => void;
  readonly release: (handle: number) => Promise<void>;
  /** Fires the source once at an uptime in nanoseconds, or never. */
  readonly fireAt: (handle: number, due: bigint | undefined) => void;
}

export function sourceTimers(
  { objects, lifetime }: Pick<DispatchContext, "objects" | "lifetime">,
  sources: Pick<Sources, "setTimer">,
): SourceTimers {
  const timer = (handle: number): DispatchSource | undefined => {
    const source = objects.find(handle, isSource);
    return source?.type === SourceType.Timer ? source : undefined;
  };
  return {
    isTimer: (handle) => timer(handle)?.cancelled === false,
    retain: (handle) => {
      const source = timer(handle);
      if (source) lifetime.retain(source);
    },
    release: async (handle) => {
      const source = timer(handle);
      if (source) await lifetime.release(source);
    },
    fireAt: (handle, due) => {
      const source = timer(handle);
      if (source) sources.setTimer(source, due ?? TIME_FOREVER, TIME_FOREVER);
    },
  };
}
