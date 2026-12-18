import { BLOCK_INVOKE_OFFSET } from "../foundation/host/constants";
import type { ServiceHost } from "../services/host";
import type { ObjcCore } from "./core";

/** Calling, copying and releasing guest blocks from host code. */
export function blockServices(
  core: ObjcCore,
): Pick<ServiceHost, "callBlock" | "copyBlock" | "releaseBlock"> {
  const { memory, guest, late } = core;
  return {
    callBlock: (block, args) =>
      guest.callGuest(memory.read(block + BLOCK_INVOKE_OFFSET), [block, ...args]),
    copyBlock: (block) => late.dispatch().copy(block),
    releaseBlock: (block) => late.dispatch().release(block),
  };
}
