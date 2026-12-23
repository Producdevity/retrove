import { createCPU, type GuestCPU } from "../../cpu/cpu";
import { ExecutionBudget } from "../../cpu/execution-budget";
import { loadLibrary, selectLibraries, type NamedLibrary } from "../../cxx/library/select";
import { faultChecksSetting, ownCpuEnabled } from "../../cpu/translation/settings";
import { translationAppKey } from "../../cpu/translation/translation-data";
import { Heap } from "../../memory/guest-memory";
import { DEMANDED, demandedFrameworks } from "../frameworks/catalog";
import type { LoadedImage, Startup } from "../macho/load";
import { parseMachO, type MachOImage } from "../macho/macho";
import type { IpaArchive } from "../package/ipa";
import { appProfile } from "../profiles/app-manifest";
import { prepareApplication } from "../profiles/index";
import { resolveScheduling } from "../threads/scheduling";
import { threadImports } from "../threads/threads";
import { collectFunctions, frameworkLayer, type FrameworkLayer } from "./framework-imports";
import {
  graphicsWorker,
  systemLayer,
  type ImportContext,
  type PreparedApplication,
  type Resources,
  type SystemLayer,
} from "./guest-imports";
import type { GuestReport } from "./guest-report";
import { GuestRunner } from "./guest-runner";
import { HostCalls } from "./host-calls";
import { HostGates, RETURN } from "./host-gates";
import { lazyBinder, linkGuest, type ImportLookup } from "./link";
import type { ResolvedOptions } from "./options";
import type { RunState } from "./run-state";
import { hasManagedCode } from "./memory-fault";
import { hex, label } from "./snapshot";

export interface Executable {
  readonly prepared: PreparedApplication;
  readonly image: MachOImage;
  readonly cpu: GuestCPU;
}
export interface Linked {
  readonly context: ImportContext;
  readonly system: SystemLayer;
  readonly frameworks: FrameworkLayer;
  readonly calls: HostCalls;
  readonly load: LoadedImage;
  readonly startup: Startup;
  readonly unresolved: number;
  readonly lookup: ImportLookup;
  /** Initializers of the guest C++ libraries, which run before any of the app's own code. */
  readonly libraryInitializers: readonly number[];
}

/** Reads, patches and parses the executable, then starts the CPU that will run it. */
export async function openExecutable(
  ipa: IpaArchive,
  options: ResolvedOptions,
  report: GuestReport,
): Promise<Executable> {
  const { signal, diagnostic } = options,
    { state } = report;
  report.milestone("Read executable", { path: label(ipa.executablePath) });
  signal?.throwIfAborted();
  let bytes = await ipa.readExecutable();
  const prepared = await prepareApplication(ipa, bytes, diagnostic);
  bytes = prepared.bytes;
  signal?.throwIfAborted();
  report.milestone("Parse ARM Mach-O", { executableBytes: bytes.length });
  const image = parseMachO(bytes);
  state.parts.image = image;
  const unique = new Set(image.imports.filter((b) => b.mode !== "weak").map((b) => b.name));
  state.link = {
    entry: image.entry,
    imports: unique.size,
    executableBytes: bytes.length,
    segmentCount: image.segments.length,
    dylibCount: image.dylibs.length,
  };
  report.milestone("Initialize ARM WebAssembly CPU", {
    entry: hex(image.entry),
    imports: unique.size,
  });
  const cpu = await createCPU({
    budget: ExecutionBudget.Blocks,
    cpu: ownCpuEnabled() ? "own" : "unicorn",
    faults: faultChecksSetting() ?? hasManagedCode(ipa.entries.keys()),
    translationProfile: await translationAppKey(ipa.info?.["CFBundleIdentifier"]),
  });
  state.parts.cpu = cpu;
  signal?.throwIfAborted();
  return { prepared, image, cpu };
}

/** The guest libraries of the app; without a C library it starts, and fails at a call into it. */
function guestLibraries(
  image: Executable["image"],
  hosted: (name: string) => boolean,
  { diagnostic, signal }: ResolvedOptions,
): Promise<readonly NamedLibrary[]> {
  return selectLibraries(
    image,
    hosted,
    (name) => {
      diagnostic("info", "guest", `Loading ${name}`);
      return loadLibrary(name, signal);
    },
    (name, cause) => {
      signal?.throwIfAborted();
      diagnostic("warn", "guest", `Starting without ${name}, whose functions fail`, String(cause));
    },
  );
}

/** Builds every host import over a fresh heap and links the executable against them. */
export async function assemble(
  ipa: IpaArchive,
  options: ResolvedOptions,
  report: GuestReport,
  executable: Executable,
  resources: Resources,
): Promise<Linked> {
  const { cpu, image, prepared } = executable,
    { parts } = report.state;
  report.milestone("Map segments and bind imports");
  const heap = new Heap(cpu, image.segments);
  parts.heap = heap;
  const gates = new HostGates(report.state.importMetrics);
  const threads = threadImports(cpu, heap, RETURN, {
    scheduling: resolveScheduling(appProfile(ipa).entry?.scheduling),
  });
  parts.threads = threads;
  const calls = new HostCalls(cpu, threads, gates.stubs, report);
  const runner = new GuestRunner(cpu, threads, report, calls, gates.stubs, image, options.signal);
  threads.connect(runner);
  const context: ImportContext = {
    ...{ ipa, options, report, cpu, heap, image, gates, threads, runner, prepared, resources },
  };
  const system = systemLayer(context);
  runner.signals = calls.signals = system.sys.signals?.delivery;
  const remoteGraphics = await graphicsWorker(context);
  const frameworks = frameworkLayer(context, system, remoteGraphics);
  await frameworks.objc.demanded.install(
    options.everyFramework ? DEMANDED : demandedFrameworks(image.imports),
  );
  const { funcs, words } = collectFunctions(context, system, frameworks, remoteGraphics);
  let load: LoadedImage | undefined;
  funcs.set(
    "dyld_stub_binder",
    lazyBinder(context, () => load),
  );
  const hosted = (name: string) =>
    funcs.has(name) || system.cxx.data.has(name) || system.sys.data.has(name);
  const libraries = await guestLibraries(image, hosted, options);
  const linked = linkGuest(context, { system, frameworks, funcs, words, calls, libraries });
  load = linked.load;
  runner.mainLoop = {
    sounds: frameworks.sounds,
    queues: system.queues,
  };
  return {
    ...{ context, system, frameworks, calls, load },
    ...{ startup: linked.startup, unresolved: linked.unsupported.length },
    ...{ lookup: linked.lookup, libraryInitializers: linked.libraryInitializers },
  };
}

/** Closes everything the run holds, whatever fails on the way, and then reports the first failure. */
export async function release(state: RunState, resources: Resources): Promise<void> {
  const { al, objc, audio, threads, cpu } = state.parts;
  const steps: readonly (() => unknown)[] = [
    () => resources.closeGraphics?.(),
    () => al?.close(),
    () => objc?.close(),
    () => resources.sounds?.close(),
    () => resources.queues?.close(),
    () => audio?.close(),
    () => resources.closeAudioFiles?.(),
    () => resources.closeDatabases?.(),
    () => resources.closeFiles?.(),
    () => threads?.close(),
    () => cpu?.close(),
  ];
  const failures: unknown[] = [];
  for (const step of steps)
    try {
      const closing = step();
      if (closing instanceof Promise) await closing;
    } catch (error) {
      failures.push(error);
    }
  if (failures.length) throw failures[0];
}
