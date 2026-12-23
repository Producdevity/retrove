import { deferredFunctions } from "../../ios/objc/deferred";
import type { ToolboxFunctions, ToolboxHost } from "./host";
import {
  CodecFunctions,
  FileFunctions,
  MusicFunctions,
  QueueFunctions,
  UnitFunctions,
} from "./names";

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
    ...deferredFunctions(UnitFunctions, async () => {
      const { componentFunctions } = await import("../units/component/functions");
      return componentFunctions(host);
    }),
    ...deferredFunctions(CodecFunctions, async () => {
      const { codecFunctions } = await import("../codecs/component/functions");
      return codecFunctions(host);
    }),
    ...deferredFunctions(MusicFunctions, async () => {
      const { musicFunctions } = await import("../music/module");
      return musicFunctions(host);
    }),
  };
}
