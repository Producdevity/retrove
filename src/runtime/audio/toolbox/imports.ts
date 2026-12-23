import { deferredFunctions } from "../../ios/objc/deferred";
import type { ToolboxFunctions, ToolboxHost } from "./host";
import { FileFunctions, QueueFunctions } from "./names";

/** AudioToolbox functions that few games use: only their names are part of the start-up code. */
export function audioToolbox(host: ToolboxHost): ToolboxFunctions {
  return {
    ...deferredFunctions(FileFunctions, async () => {
      const { fileFunctions } = await import("../files/extended/module");
      return fileFunctions(host);
    }),
    ...deferredFunctions(QueueFunctions, async () => {
      const { queueFunctions } = await import("../queue/tap/functions");
      return queueFunctions(host);
    }),
  };
}
