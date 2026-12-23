import { RTLD, type SymbolScope } from "../libc/dl-imports";
import { coreFoundation, type CoreFoundation } from "../foundation/corefoundation";
import type { TouchUIKit } from "../uikit/touch/touch";
import { isKind, standardHost, type ObjcCore } from "./core";
import type { DisplayLinks } from "./display-links";
import type { FoundationObjects } from "./late-bindings";
import type { ObjectIdentity } from "./object-identity";
import { requiredGate } from "./runtime-types";

/** Looks a symbol up as dlsym does. */
async function symbolAddress(
  { options, guest }: ObjcCore,
  name: string,
  scope: SymbolScope,
): Promise<number> {
  const dlsym = options.sys?.funcs["_dlsym"];
  if (!dlsym) return 0;
  const text = guest.heap.string(name.slice(1));
  try {
    return Number(
      await dlsym((index) => [scope === "app" ? RTLD.Default : RTLD.Next, text][index] ?? 0),
    );
  } finally {
    guest.heap.free(text);
  }
}

export function installCoreFoundation(
  core: ObjcCore,
  objects: FoundationObjects,
  input: TouchUIKit,
  displays: DisplayLinks,
  identity: ObjectIdentity,
): CoreFoundation {
  const { registry, ownership, memory, strings, guest, options } = core;
  const quartz = () => ownership.coreGraphics;
  return coreFoundation({
    ...standardHost(core),
    cpu: guest.cpu,
    read: memory.read,
    warn: (message) => options.diagnostic("warn", "guest", message),
    zero: memory.zero,
    threadId: ownership.threadId,
    onThreadExit: ownership.onThreadExit,
    names: registry.names,
    callGuest: guest.callGuest,
    hostGate: (binding, implementation) => requiredGate(options.hostGate)(binding, implementation),
    release: ownership.releaseFromHost,
    makeString: strings.makeString,
    makeUTF16: strings.makeUTF16,
    utf8: strings.utf8,
    linkedText: strings.linked,
    foundation: {
      described: objects.described,
      number: objects.number,
      unbox: objects.unbox,
      plist: objects.plist,
      property: objects.property,
      get: objects.get,
      associated: (pointer, key, value) =>
        objects.associated(pointer, key, value) ?? Promise.resolve(),
      entries: objects.archiveEntries,
      singleton: objects.singleton,
      formatted: objects.formatted,
    },
    heap: {
      alloc: (bytes) => guest.heap.alloc(bytes),
      free: (address) => guest.heap.free(address),
      size: (address) => guest.heap.live.get(address),
    },
    isKind: (pointer, name) => isKind(core, pointer, name),
    array: input.array,
    retainCount: (pointer) => quartz()?.retainCount(pointer) ?? ownership.owned.get(pointer)?.count,
    quartzTypeId: (pointer) => quartz()?.typeId(pointer),
    items: input.items,
    getRunLoop: displays.getRunLoop,
    blocks: () => core.late.dispatch(),
    retainQueue: (queue) => core.late.dispatch().retainQueue(queue),
    symbol: (name, scope) => symbolAddress(core, name, scope),
    sourceTimers: () => core.late.dispatch().sourceTimers,
    graphics: (name, words) => core.late.graphics()(name, words),
    equal: identity.equalObjects,
    hash: identity.hashObject,
  });
}
