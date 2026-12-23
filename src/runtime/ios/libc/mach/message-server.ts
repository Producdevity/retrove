import type { ThreadCpu } from "../../threads/thread-types";
import type { Heap } from "../../../memory/guest-memory";
import { PAGE_BYTES } from "../darwin-memory";
import artifact from "./message-server.json";

const READ_EXECUTE = 5;

/** mach_msg_server and mach_msg_server_once as guest code over the host's mach_msg. */
export function messageServerFunctions(
  cpu: Pick<ThreadCpu, "write" | "protect">,
  heap: Pick<Heap, "alloc">,
  calls: { readonly message: number; readonly calloc: number; readonly free: number },
): ReadonlyMap<string, number> {
  const code = Uint8Array.from(atob(artifact.code), (character) => character.charCodeAt(0)),
    view = new DataView(code.buffer),
    { symbols } = artifact;
  view.setUint32(symbols.retrove_server_message, calls.message, true);
  view.setUint32(symbols.retrove_server_calloc, calls.calloc, true);
  view.setUint32(symbols.retrove_server_free, calls.free, true);
  const base = heap.alloc(PAGE_BYTES, PAGE_BYTES);
  if (!base) throw new Error("Unable to allocate the Mach message server.");
  cpu.write(base, code);
  cpu.protect(base, PAGE_BYTES, READ_EXECUTE);
  return new Map([
    ["_mach_msg_server", base + symbols.retrove_mach_msg_server],
    ["_mach_msg_server_once", base + symbols.retrove_mach_msg_server_once],
  ]);
}
