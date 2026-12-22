import type { FileManagerHost } from "../foundation/files/types";
import type { ObjcCore } from "./core";
import type { DisplayLinks } from "./display-links";
import type { FoundationObjects } from "./late-bindings";
import { requiredGate } from "./runtime-types";

type FileLoopServices = Pick<
  FileManagerHost,
  "currentLoop" | "addLoopSource" | "blocks" | "threads" | "hostGate"
>;
/** What file handles need to work in the background: run loops, blocks and threads. */
export function fileLoopServices(
  { late, guest, options }: ObjcCore,
  objects: FoundationObjects,
  displays: DisplayLinks,
): FileLoopServices {
  return {
    currentLoop: () => displays.getRunLoop(),
    addLoopSource: (source) => objects.loopSources.add(source),
    blocks: late.dispatch,
    threads: guest.threads,
    hostGate: (binding, implementation) => requiredGate(options.hostGate)(binding, implementation),
  };
}
