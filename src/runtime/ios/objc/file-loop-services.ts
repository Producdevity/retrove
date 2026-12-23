import type { FileManagerHost } from "../foundation/files/types";
import { BlockField } from "../threads/block-runtime";
import { responds, type ObjcCore } from "./core";
import { MAIN_THREAD } from "./object-ownership";
import type { DisplayLinks } from "./display-links";
import type { FoundationObjects } from "./late-bindings";
import { requiredGate } from "./runtime-types";

type FileLoopServices = Pick<
  FileManagerHost,
  | "currentLoop"
  | "addLoopSource"
  | "inMode"
  | "blocks"
  | "threads"
  | "hostGate"
  | "threadId"
  | "onMainThread"
  | "responds"
  | "callBlock"
  | "callGuest"
>;
/** What file handles need to work in the background: run loops, blocks and threads. */
export function fileLoopServices(
  core: ObjcCore,
  objects: FoundationObjects,
  displays: DisplayLinks,
): FileLoopServices {
  const { late, guest, memory, options, ownership } = core;
  return {
    currentLoop: () => displays.getRunLoop(),
    inMode: (loop, registered, mode) => displays.commonModes.covers(loop, registered, mode),
    addLoopSource: (source) => objects.loopSources.add(source),
    blocks: late.dispatch,
    threads: guest.threads,
    hostGate: (binding, implementation) => requiredGate(options.hostGate)(binding, implementation),
    threadId: ownership.threadId,
    onMainThread: () => ownership.threadId() === MAIN_THREAD,
    responds: (self, selector) => responds(core, self, selector),
    callGuest: guest.callGuest,
    callBlock: (block, args) =>
      guest.callGuest(memory.read(block + BlockField.Invoke), [block, ...args]),
  };
}
