import { coreFoundation, type CoreFoundation } from "../foundation/corefoundation";
import type { TouchUIKit } from "../uikit/touch/touch";
import { isKind, standardHost, type ObjcCore } from "./core";
import type { DisplayLinks } from "./display-links";
import type { FoundationObjects } from "./late-bindings";
import type { ObjectIdentity } from "./object-identity";
import { requiredGate } from "./runtime-types";

const RTLD_DEFAULT = 0xfffffffe;

/** Looks a symbol up among those of the app and of the system, as dlsym with RTLD_DEFAULT does. */
async function symbolAddress({ options, guest }: ObjcCore, name: string): Promise<number> {
  const dlsym = options.sys?.funcs["_dlsym"];
  if (!dlsym) return 0;
  const text = guest.heap.string(name.slice(1));
  try {
    return Number(await dlsym((index) => [RTLD_DEFAULT, text][index] ?? 0));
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
    zero: memory.zero,
    names: registry.names,
    callGuest: guest.callGuest,
    hostGate: (binding, implementation) => requiredGate(options.hostGate)(binding, implementation),
    release: ownership.releaseFromHost,
    makeString: strings.makeString,
    makeUTF16: strings.makeUTF16,
    utf8: strings.utf8,
    linkedText: strings.linked,
    foundation: {
      description: objects.description,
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
    symbol: (name) => symbolAddress(core, name),
    graphics: (name, words) => core.late.graphics()(name, words),
    equal: identity.equalObjects,
    hash: identity.hashObject,
  });
}
