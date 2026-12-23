import { GuestLibraries } from "../../cxx/library/install";
import type { NamedLibrary } from "../../cxx/library/select";
import { guestBindings } from "../../graphics/guest-bindings";
import { guestErrorCheck } from "../../graphics/guest-error-check";
import { GuestLayout } from "../../memory/guest-layout";
import { read32, write32 } from "../../memory/guest-memory";
import { vfpBuiltins } from "../compiler-rt/vfp";
import { fenvFunctions } from "../libc/fenv";
import { guestLibc } from "../libc/guest-libc";
import { messageServerFunctions } from "../libc/mach/message-server";
import type { Binding } from "../macho/fixups";
import { loadMachO, prepareStartup, type LoadedImage, type MachOMemory } from "../macho/load";
import { initialized } from "../objc/runtime-types";
import { guestMutexFunctions } from "../threads/guest-mutex";
import { waitingForDownload } from "./download-waits";
import type { FrameworkLayer, GraphicsWords } from "./framework-imports";
import type { ImportContext, SystemLayer } from "./guest-imports";
import type { HostCalls } from "./host-calls";
import { GATE_BYTES, GATES, RETURN, type HostFunction } from "./host-gates";
import { importTarget } from "./import-target";
import { hex, label } from "./snapshot";

const ARM_GATE_LOOP = 0xeafffffe;
const GATE_WORD = 4;
const READ_EXECUTE = 5;
const READ_WRITE = 3;
const STACK_TOP = GuestLayout.StackTop;
const STACK_SIZE = GuestLayout.StackTop - GuestLayout.StackBottom;
const Register = { Ip: 12, Sp: 13 } as const;
const BINDER_OFFSET = 4;
const BINDER_FRAME = 8;
const LISTED_UNSUPPORTED = 40;

type Functions = Map<string, HostFunction | undefined>;
interface Layers {
  readonly system: SystemLayer;
  readonly frameworks: FrameworkLayer;
  readonly funcs: Functions;
  readonly words: GraphicsWords;
  readonly calls: HostCalls;
  readonly libraries: readonly NamedLibrary[];
}

/** dyld's lazy binder: binds the slot the stub names, then jumps to its target. */
export function lazyBinder(context: ImportContext, loaded: () => LoadedImage | undefined) {
  const { cpu } = context;
  return () => {
    const sp = cpu.getReg(Register.Sp),
      offset = read32(cpu, sp + BINDER_OFFSET),
      binding = initialized(loaded(), "load").lazyTargets.get(offset);
    if (!binding?.target) throw Error("No dyld lazy binding at stream offset " + hex(offset));
    write32(cpu, binding.slot, binding.value);
    cpu.setReg(Register.Sp, sp + BINDER_FRAME);
    cpu.setReg(Register.Ip, binding.target);
    return { jump: binding.target };
  };
}

/** The import gates and the main stack; a missed import trap stays at its own address until the bounded CPU slice ends. */
function mapGates(context: ImportContext, calls: HostCalls): void {
  const { cpu } = context;
  cpu.map(GATES, GATE_BYTES, READ_EXECUTE);
  const gateCode = new Uint8Array(GATE_BYTES);
  const gateView = new DataView(gateCode.buffer);
  for (let i = 0; i < gateCode.length; i += GATE_WORD) gateView.setUint32(i, ARM_GATE_LOOP, true);
  cpu.write(GATES, gateCode);
  cpu.map(STACK_TOP - STACK_SIZE, STACK_SIZE, READ_WRITE);
  cpu.trapRange(GATES, RETURN - 1, (_, at) => {
    calls.pending = at;
  });
}

/** ARM leaves that run hot libc, VFP, mutex and GL routines in guest code. */
function nativeLeaves(context: ImportContext, funcs: Functions, words: GraphicsWords) {
  const { cpu, heap, gates } = context,
    { hostGate } = gates;
  const libSystem = (name: string) => hostGate({ name, library: "libSystem" }, funcs.get(name));
  const libc = guestLibc(cpu, heap, {
    memcpy: libSystem("_memcpy"),
    memset: libSystem("_memset"),
    divide: libSystem("___umodsi3"),
    qsort: libSystem("_qsort"),
  });
  const vfp = vfpBuiltins(cpu, heap);
  const fenv = fenvFunctions(cpu, heap);
  const mutexes = guestMutexFunctions(cpu, heap, {
    budget: cpu.budget,
    lock: libSystem("_pthread_mutex_lock"),
    unlock: libSystem("_pthread_mutex_unlock"),
  });
  const getError = funcs.get("_glGetError");
  const errorCheck =
    words.errorFlag && getError
      ? guestErrorCheck(
          cpu,
          heap,
          words.errorFlag,
          hostGate({ name: "_glGetError", library: "OpenGLES" }, getError),
        )
      : 0;
  const gl = (name: string) => hostGate({ name, library: "OpenGLES" }, funcs.get(name));
  const bindings =
    words.bindingShadow &&
    funcs.get("_glBindBuffer") &&
    funcs.get("_glActiveTexture") &&
    funcs.get("_glBindTexture")
      ? guestBindings(cpu, heap, words.bindingShadow, {
          bindBuffer: gl("_glBindBuffer"),
          activeTexture: gl("_glActiveTexture"),
          bindTexture: gl("_glBindTexture"),
        })
      : new Map<string, number>();
  const messageServer = messageServerFunctions(cpu, heap, {
    message: libSystem("_mach_msg"),
    calloc: libSystem("_calloc"),
    free: libSystem("_free"),
  });
  return { libc, vfp, fenv, mutexes, bindings, errorCheck, messageServer };
}

/** What an import name binds to: guest-visible data or code, a host function, or nothing. */
export interface ImportTarget {
  readonly address: number | null | undefined;
  readonly host: HostFunction | undefined;
}
export interface ImportLookup {
  readonly find: (name: string) => ImportTarget;
  /** Every name the tables list; Objective-C constants are only created when asked for. */
  readonly names: () => string[];
}

function importLookup(context: ImportContext, layers: Layers): ImportLookup {
  const { threads } = context,
    { sys, cxx } = layers.system,
    { objc, dispatch, cg } = layers.frameworks;
  const native = nativeLeaves(context, layers.funcs, layers.words);
  const leaves = [
    native.libc,
    native.bindings,
    native.vfp,
    native.fenv,
    native.mutexes,
    native.messageServer,
    threads.nativeFunctions,
  ];
  const first = (tables: readonly ReadonlyMap<string, number>[], name: string) =>
    tables.find((table) => table.has(name))?.get(name);
  const system = [...leaves, sys.data, cxx.data],
    frameworks = [dispatch.data, cg.data];
  return {
    find: (name) => ({
      address:
        first(system, name) ??
        objc.resolveData(name) ??
        first(frameworks, name) ??
        ((name === "_glGetError" && native.errorCheck) || undefined),
      host: waitingForDownload(name, layers.funcs.get(name) ?? objc.demanded.findFunction(name)),
    }),
    names: () => [
      ...layers.funcs.keys(),
      ...[...system, ...frameworks].flatMap((table) => [...table.keys()]),
    ],
  };
}

/** Places the guest libraries; their definitions then take precedence over the host's. */
function installLibraries(
  context: ImportContext,
  layers: Layers,
  lookup: ImportLookup,
): GuestLibraries {
  const { cpu, heap, image, gates } = context;
  const guest = new GuestLibraries(cpu, heap, {
    app: (name) => image.findExport(name),
    host: (name, library) => {
      const { address, host } = lookup.find(name);
      return address ?? gates.hostGate({ name, library }, host);
    },
  });
  for (const library of layers.libraries) guest.install(library);
  if (layers.libraries.some(({ name }) => name === "libc++abi"))
    layers.system.cxx.adopt?.(guest.exports);
  return guest;
}

/** Maps the executable and binds every import to native code, guest data, a host gate or a deferred page. */
function loadImage(context: ImportContext, lookup: ImportLookup, memory: MachOMemory): LoadedImage {
  const { image, gates, report } = context,
    { deferred } = report.state;
  return loadMachO(image, memory, (b: Binding) =>
    importTarget(b, { ...lookup.find(b.name), gate: gates.hostGate, deferred }),
  );
}

/** Links the executable into guest memory and lays out the startup stack. */
export function linkGuest(context: ImportContext, layers: Layers) {
  const { cpu, heap, ipa, gates, report, prepared, options } = context,
    { state } = report,
    { diagnostic } = options;
  const memory: MachOMemory = {
    map: (address, size, permissions) => cpu.map(address, size, permissions),
    write: (address, bytes) => cpu.write(address, bytes),
    read32: (p) => read32(cpu, p),
    write32: (p, v) => write32(cpu, p, v),
  };
  mapGates(context, layers.calls);
  const hostLookup = importLookup(context, layers);
  const guest = installLibraries(context, layers, hostLookup);
  const lookup: ImportLookup = {
    ...hostLookup,
    find: (name) => {
      const address = guest.exports.get(name);
      return address === undefined ? hostLookup.find(name) : { address, host: undefined };
    },
  };
  const systemAddress = (name: string): number | undefined => {
    const { address, host } = lookup.find(name);
    if (address !== null && address !== undefined) return address;
    if (!host) return undefined;
    const gate = gates.hostGate({ name, library: "Retrove" }, host);
    // Without this the GL owner still answers, but through a main-thread round trip.
    if (name.startsWith("_gl")) state.parts.remoteGraphics?.publishGates(gates.stubs);
    return gate;
  };
  layers.system.sys.symbols.resolve = (name, scope) => {
    const own = scope === "app" && context.image.findExport(name);
    if (own) return own;
    const address = systemAddress(name);
    if (address !== undefined) return address;
    const loading = layers.frameworks.objc.demanded.loadSymbol(name);
    return loading?.then(() => systemAddress(name));
  };
  const load = loadImage(context, lookup, memory);
  state.parts.remoteGraphics?.publishGates(gates.stubs);
  // Host kernels replace hot guest routines for the interpreter; translated code runs the
  // originals faster than a round trip that copies their buffers (BioShock: 21 to 30 FPS).
  const hooks = prepared.native?.({ cpu, heap }) ?? 0;
  if (hooks) diagnostic("info", "profile", `Installed ${hooks} guest fast paths`);
  if (cpu.method !== "translated")
    prepared.install?.({
      cpu,
      heap,
      gate: (name, fn) => gates.hostGate({ name, library: "Retrove" }, fn),
    });
  const startup = prepareStartup(memory, STACK_TOP, "/" + ipa.executablePath);
  const unsupported = [
    ...new Set(
      [...gates.stubs.values()]
        .filter((s) => !s.fn)
        .map((s) => s.binding.name)
        .concat([...state.deferred.keys()]),
    ),
  ].sort();
  state.link = {
    ...state.link,
    initializers: load.initializers.length,
    unsupportedCount: unsupported.length,
    unsupported: unsupported.slice(0, LISTED_UNSUPPORTED).map(label),
  };
  if (unsupported.length)
    diagnostic(
      "debug",
      "linker",
      "Unresolved imports in this executable",
      unsupported.map(label).join("\n"),
    );
  return { load, startup, unsupported, lookup, libraryInitializers: guest.initializers };
}
