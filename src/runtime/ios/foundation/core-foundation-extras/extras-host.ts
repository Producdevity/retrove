import type { FrameworkHost } from "../../frameworks/framework";
import type { RunLoopSources } from "../run-loop-sources";
import type { DispatchService } from "../../objc/runtime-types";
import type { CoreFoundationFunction, CoreFoundationHost } from "../core-foundation/types";

export type Functions = Record<string, CoreFoundationFunction>;
/** What the CoreFoundation types that are loaded on demand are built on. */
export interface ExtrasHost {
  readonly cf: CoreFoundationHost;
  /** The functions of the main bundle. */
  readonly functions: Readonly<Functions>;
  readonly sources: RunLoopSources;
  readonly dispatch: () => DispatchService;
  readonly threadId: () => number;
  /** Calls a function of the system library, or returns undefined where it does not exist. */
  readonly system: (name: string, args: readonly number[]) => number | undefined;
}

export function extrasHost({ core, foundation: { cf } }: FrameworkHost): ExtrasHost {
  return {
    cf: cf.host,
    functions: cf.funcs,
    sources: core.late.runLoopSources(),
    dispatch: core.late.dispatch,
    threadId: core.ownership.threadId,
    system: (name, args) => {
      const result = core.options.sys?.funcs[name]?.((index) => args[index] ?? 0);
      return typeof result === "number" ? result : undefined;
    },
  };
}
