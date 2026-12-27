import { WORD_BYTES } from "../abi/scalars";
import { touchUIKit, type TouchUIKit } from "../uikit/touch/touch";
import { parsePlist } from "../../formats/plist";
import { compareExchange32, store32 } from "../../memory/guest-atomics";
import { encodeBinaryPlist } from "../foundation/archives/plist-writer";
import { DataField } from "../foundation/data";
import type { CharacterSets } from "../foundation/character-set-host";
import type { CoreFoundation } from "../foundation/corefoundation";
import { foundation } from "../foundation/foundation";
import { BLOCK_INVOKE_OFFSET } from "../foundation/host/constants";
import type { FoundationParams } from "../foundation/host/types";
import { fileManager, type FileObjects } from "../foundation/foundation-files";
import { installConditionLocks } from "../foundation/condition-locks";
import { installLocks } from "../foundation/locks";
import { installPorts, type PortRunLoops } from "../foundation/ports";
import { scannerHost } from "./locale-separator";
import { installScanners } from "../foundation/scanner-host";
import { installStringSearch } from "../foundation/string-search";
import { installStringEditing } from "../foundation/text/string-editing";
import { decodeText } from "../foundation/text/encoding";
import { securityImports } from "../security/bindings";
import { KEYCHAIN_FILE } from "../security/constants";
import type { Application } from "./application";
import { structureSender } from "./structure-send";
import { objectIdentity } from "./object-identity";
import { isKind, standardHost, type ObjcCore } from "./core";
import { characterSetData } from "./character-set-data";
import { systemServices } from "./system-services";
import { fileLoopServices } from "./file-loop-services";
import { installCoreFoundation } from "./core-foundation-services";
import type { DisplayLinks } from "./display-links";
import type { HostMethod, HostResult } from "./host";
import type { FoundationObjects } from "./late-bindings";

const INSTRUCTION_QUALIFIERS = /^[rnNoORV]+/;
/** The return value, receiver and selector at the start of a method encoding. */
const FIXED_ARGUMENTS = /^.*?\d*@\d*:\d*/;
export interface FoundationFrameworks {
  readonly input: TouchUIKit;
  readonly ports: PortRunLoops;
  readonly foundation: FoundationObjects;
  readonly characterSets: CharacterSets;
  readonly cf: CoreFoundation;
  readonly files: FileObjects;
  readonly security: ReturnType<typeof securityImports>;
  readonly equalObjects: (first: number, second: number) => Promise<number>;
  readonly hashObject: (pointer: number) => number | Promise<HostResult>;
}
/** UIKit input over the page, the class name of an object and the movie that backs a view. */
function installInput(core: ObjcCore, application: Application): TouchUIKit {
  const { registry, ownership, memory, strings, late, options, platform } = core;
  return touchUIKit({
    glPresented: options.glPresented,
    onUIKitFrame: options.onUIKitFrame,
    screen: application.profile.screen,
    movieVideo: (view: number) =>
      late.movies().videoForView(view) ?? late.bindings.layerVideos?.(view),
    viewSurface: (view: number) => late.bindings.viewSurfaces?.(view),
    viewPainter: (view: number) => late.bindings.viewPainters?.(view),
    currentThread: ownership.threadId,
    onThreadExit: ownership.onThreadExit,
    sendStructure: structureSender(core),
    callBlock: (block, args) =>
      core.guest.callGuest(memory.read(block + BLOCK_INVOKE_OFFSET), [block, ...args]),
    copyBlock: (block) => late.dispatch().copy(block),
    releaseBlock: (block) => late.dispatch().release(block),
    withWords: async (count, use) => {
      const address = memory.zero(count * WORD_BYTES);
      try {
        return await use(address);
      } finally {
        core.guest.heap.free(address);
      }
    },
    loadClass: (name) => late.bindings.classNamed?.(name) ?? registry.names.get(name) ?? 0,
    className: (pointer: number) => registry.classes.get(memory.read(pointer))?.name ?? "unknown",
    nameOfClass: (cls) => registry.record(cls).name,
    heap: core.guest.heap,
    getOrientation: () => application.statusBar.orientation,
    getCoreGraphics: () => ownership.coreGraphics,
    ...standardHost(core),
    linkedText: strings.linked,
    names: registry.names,
    releaseFromHost: ownership.releaseFromHost,
    lookup: registry.lookup,
    selector: registry.selector,
    selectorName: memory.cString,
    read: memory.read,
    readBytes: memory.bytes,
    nibs: late.nibs,
    readFile: (path: string) => late.files().contents(strings.string(path)),
    graphics: platform.graphics,
    signal: platform.signal,
    ipa: core.ipa,
    mediaHost: options.mediaHost,
    diagnostic: options.diagnostic,
  });
}
/** Scanners, string search, locks and ports. */
function installSynchronization(
  core: ObjcCore,
  input: TouchUIKit,
  displays: DisplayLinks,
): Pick<FoundationFrameworks, "ports" | "characterSets"> {
  const { registry, ownership, memory, guest } = core;
  const host = standardHost(core);
  const characterSets = installScanners(scannerHost(core, host), characterSetData(core));
  installStringSearch(
    {
      text: core.strings.text,
      write: memory.write,
      structureMethod: (selector, implementation) => {
        registry.method(
          "NSString",
          false,
          selector,
          Object.assign(implementation, { stret: true as const }),
        );
      },
    },
    characterSets,
  );
  installStringEditing({ ...host, array: input.array }, characterSets);
  const waitMethod = (name: string, selector: string, implementation: HostMethod) =>
    registry.method(name, false, selector, implementation);
  const lockHost = {
    ...host,
    read: memory.read,
    compareExchange: (pointer: number, expected: number, value: number) =>
      compareExchange32(guest.cpu, pointer, expected, value),
    store: (pointer: number, value: number) => store32(guest.cpu, pointer, value),
    currentThread: ownership.threadId,
    waitMethod,
  };
  installLocks(lockHost);
  installConditionLocks(lockHost);
  const ports = installPorts({
    ...host,
    covers: (loop, modes, mode) => displays.commonModes.covers(loop, modes, mode),
  });
  return { ports, characterSets };
}
function installFoundation(
  core: ObjcCore,
  input: TouchUIKit,
  displays: DisplayLinks,
): FoundationObjects {
  const { registry, ownership, memory, strings, late, guest, options } = core;
  const params: FoundationParams = {
    hostClass: registry.hostClass,
    method: registry.method,
    alloc: ownership.alloc,
    destroy: ownership.destroy,
    retain: ownership.retain,
    lifetime: ownership,
    autorelease: ownership.autorelease,
    text: strings.text,
    string: strings.string,
    write: memory.write,
    send: core.messenger.send,
    cpu: guest.cpu,
    heap: guest.heap,
    names: registry.names,
    read: memory.read,
    utf8: strings.utf8,
    lookup: registry.lookup,
    loadClass: (name) => late.bindings.classNamed?.(name) ?? 0,
    selector: registry.selector,
    array: input.array,
    items: input.items,
    threads: guest.threads,
    ipa: core.ipa,
    isKind: (pointer, name) => isKind(core, pointer, name),
    identify: (pointer) => {
      const owner = registry.classes.get(pointer);
      return owner
        ? { name: owner.name, isClass: true }
        : { name: registry.record(memory.read(pointer)).name, isClass: false };
    },
    getDispatch: () => late.bindings.dispatch,
    callBlock: guest.callGuest,
    dataFrom: core.data.createData,
    getRunLoop: displays.getRunLoop,
    makeString: strings.makeString,
    hostGate: options.hostGate,
    webViews: input.webViews,
    diagnostic: options.diagnostic,
    getCFEntries: (pointer) => late.bindings.coreFoundation?.dictionaryEntries(pointer),
    returnType: (self, name) => {
      const types = registry.typeEncoding(memory.read(self), name);
      if (!types) throw new Error("Missing invocation method signature for " + name);
      return types.replace(INSTRUCTION_QUALIFIERS, "").charAt(0);
    },
    argumentType: (self, name) =>
      registry
        .typeEncoding(memory.read(self), name)
        ?.replace(FIXED_ARGUMENTS, "")
        .replace(INSTRUCTION_QUALIFIERS, "")
        .charAt(0),
    release: ownership.releaseFromHost,
  };
  return foundation(params);
}
/** Foundation, CoreFoundation, files and the keychain, in the order their classes register. */
export function installFoundationFrameworks(
  core: ObjcCore,
  application: Application,
  displays: DisplayLinks,
): FoundationFrameworks {
  const { registry, ownership, memory, strings, messenger, late, guest, options } = core;
  const input = (late.bindings.input = installInput(core, application));
  const { ports, characterSets } = installSynchronization(core, input, displays);
  const objects = (late.bindings.foundation = installFoundation(core, input, displays));
  const identity = objectIdentity(core);
  const host = standardHost(core);
  const cf = (late.bindings.coreFoundation = installCoreFoundation(
    core,
    objects,
    input,
    displays,
    identity,
  ));
  const files = (late.bindings.files = fileManager({
    ...host,
    cpu: guest.cpu,
    heap: guest.heap,
    sys: systemServices(options),
    names: registry.names,
    utf8: strings.utf8,
    read: memory.read,
    array: input.array,
    items: input.items,
    property: objects.property,
    plist: objects.plist,
    dataFrom: core.data.createData,
    decodeText,
    makeString: strings.makeString,
    entries: objects.archiveEntries,
    isKind: (pointer: number, name: string) => isKind(core, pointer, name),
    ...fileLoopServices(core, objects, displays),
  }));
  const security = securityImports({
    entries: (pointer) => cf.dictionaryEntries(pointer) ?? objects.archiveEntries(pointer),
    isKind: (pointer, name) => isKind(core, pointer, name),
    text: strings.text,
    bytes: (pointer) =>
      memory.bytes(memory.read(pointer + DataField.Bytes), memory.read(pointer + DataField.Length)),
    send: messenger.send,
    property: objects.property,
    retain: ownership.retain,
    release: async (pointer) => {
      await ownership.release(pointer);
    },
    write: memory.write,
    read: async () => {
      const bytes = await files.contents(strings.string(KEYCHAIN_FILE));
      return bytes ? parsePlist(bytes) : [];
    },
    save: (items) => files.writeArchive(strings.string(KEYCHAIN_FILE), encodeBinaryPlist(items)),
  });
  return {
    input,
    ports,
    characterSets,
    foundation: objects,
    cf,
    files,
    security,
    ...identity,
  };
}
