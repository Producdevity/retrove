import { pointerTables, type PointerTables } from "../foundation/pointer-tables";
import type { ObjcCore } from "./core";
import { exceptionRaiser } from "./key-value-raising";
import { requiredGate } from "./runtime-types";

const tables = new WeakMap<ObjcCore, PointerTables>();
/** One C table API per runtime, shared by the function table and the data symbol resolver. */
export function corePointerTables(
  core: ObjcCore,
  array: (items: number[]) => number,
): PointerTables {
  const existing = tables.get(core);
  if (existing) return existing;
  const { memory, ownership, strings, messenger, guest, options } = core;
  const created = pointerTables({
    read: memory.read,
    write: memory.write,
    zero: memory.zero,
    send: messenger.send,
    retain: ownership.retain,
    release: ownership.releaseFromHost,
    autorelease: ownership.autorelease,
    text: strings.text,
    string: strings.string,
    alloc: (bytes) => guest.heap.alloc(bytes),
    free: (address) => guest.heap.free(address),
    array,
    callGuest: guest.callGuest,
    hostGate: (info, handler) => requiredGate(options.hostGate)(info, handler),
    raise: exceptionRaiser(core),
  });
  tables.set(core, created);
  return created;
}
