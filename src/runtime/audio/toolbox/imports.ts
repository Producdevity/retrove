import { deferredFunctions } from "../../ios/frameworks/deferred";
import type { ToolboxFunctions, ToolboxHost, ToolboxResult } from "./host";
import {
  CodecFunctions,
  FileFunctions,
  MusicFunctions,
  QueueFunctions,
  UnitFunctions,
} from "./names";

/** kAudio_UnimplementedError, for a function whose code cannot be downloaded. */
const UNIMPLEMENTED = -4;
/** Functions without a status, which find nothing instead. */
const VALUES =
  /^_(?:CAShow|AUParameter(?:Value|Format)|Audio\w+Get(?:Host)?Icon|\w+LastActiveTime)/u;

/** AudioToolbox functions that few games use: only their names are part of the start-up code. */
export function audioToolbox(host: ToolboxHost): ToolboxFunctions {
  const functions = (names: readonly string[], load: () => Promise<ToolboxFunctions>) =>
    deferredFunctions<ToolboxResult>(
      names,
      { name: "a part of AudioToolbox", load, offline: ({ message }) => host.warn(message) },
      (name) => (VALUES.test(name) ? 0 : UNIMPLEMENTED),
    );
  return {
    ...functions(FileFunctions, async () => {
      const { fileFunctions } = await import("../files/extended/module");
      return fileFunctions(host);
    }),
    ...functions(QueueFunctions, async () => {
      const { queueFunctions } = await import("../queue/tap/functions");
      return queueFunctions(host);
    }),
    ...functions(UnitFunctions, async () => {
      const { componentFunctions } = await import("../units/component/functions");
      return componentFunctions(host);
    }),
    ...functions(CodecFunctions, async () => {
      const { codecFunctions } = await import("../codecs/component/functions");
      return codecFunctions(host);
    }),
    ...functions(MusicFunctions, async () => {
      const { musicFunctions } = await import("../music/module");
      return musicFunctions(host);
    }),
  };
}
