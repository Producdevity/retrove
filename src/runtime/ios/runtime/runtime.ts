import type { IpaArchive } from "../package/ipa";
import { assemble, openExecutable, release, type Linked } from "./assemble";
import { GuestExit } from "./fault";
import type { Resources } from "./guest-imports";
import { GuestReport } from "./guest-report";
import { resolveOptions, type ResolvedOptions, type RuntimeOptions } from "./options";
import { RunState } from "./run-state";
import { hex } from "./snapshot";

export type { RuntimeOptions };
export interface GuestResult {
  readonly exitStatus: number | undefined;
  readonly calls: number;
}
const Register = { Sp: 13 } as const;
/** Initializers between progress reports. */
const INITIALIZER_MILESTONE = 128;
/** Longer than while playing: only the loading screen moves, and each turn delays the start. */
const INITIALIZER_TURN_MS = 50;

/** Installs the Objective-C metadata and reports the classes and selectors Retrove lacks. */
function installObjc(report: GuestReport, linked: Linked): void {
  const { diagnostic, signal } = linked.context.options,
    { objc } = linked.frameworks,
    { state } = report;
  signal?.throwIfAborted();
  report.milestone("Install Objective-C metadata", {
    initializers: linked.load.initializers.length,
    unresolvedImports: linked.unresolved,
  });
  objc.install(linked.context.image);
  const missing = objc.coverage();
  state.link = {
    ...state.link,
    unimplementedClasses: missing.classes.length,
    unimplementedSelectors: missing.selectors.length,
  };
  if (missing.classes.length || missing.selectors.length)
    diagnostic(
      "debug",
      "coverage",
      "Unimplemented classes and selectors",
      "Classes (" +
        missing.classes.length +
        "): " +
        missing.classes.join(", ") +
        "\n\nSelectors (" +
        missing.selectors.length +
        "):\n" +
        missing.selectors.join("\n"),
    );
}

/** Opens the saves, which may have to wait for another tab; stopping the game ends that wait. */
async function openFiles(linked: Linked, signal: AbortSignal | undefined): Promise<void> {
  let stop = (): void => undefined;
  const stopped = new Promise<void>((resolve) => {
    stop = resolve;
  });
  signal?.addEventListener("abort", stop);
  try {
    signal?.throwIfAborted();
    await Promise.race([linked.system.sys.openFiles(), stopped]);
    signal?.throwIfAborted();
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

/** Runs the initializers and the entry point, then the guest's exit handlers. */
async function execute(report: GuestReport, linked: Linked): Promise<GuestResult> {
  const { runner, cpu, options } = linked.context,
    { load, startup } = linked,
    { objc } = linked.frameworks,
    { state } = report;
  try {
    cpu.setReg(Register.Sp, runner.baseSP);
    for (const pc of linked.libraryInitializers) await runner.call(pc, startup.args);
    report.milestone("Objective-C +load");
    await objc.start();
    for (const [i, pc] of load.initializers.entries()) {
      state.phase = "initializer " + (i + 1) + "/" + load.initializers.length + " at " + hex(pc);
      if (i % INITIALIZER_MILESTONE === 0) report.milestone(state.phase);
      await runner.call(pc, startup.args);
      state.completedInitializers++;
      await runner.dueTurn(INITIALIZER_TURN_MS);
    }
    report.milestone("Application entry at " + hex(load.entry));
    const thread = load.entryKind === "thread";
    state.exitStatus = (await runner.call(load.entry, thread ? [] : startup.args, thread)) | 0;
  } catch (e) {
    if (!(e instanceof GuestExit)) throw e;
    state.exitStatus = e.status;
  }
  const { exitStatus } = state;
  report.milestone("Run exit handlers", { exitStatus });
  const { finalizers } = linked.system.sys;
  for (let fn = finalizers.pop(); fn; fn = finalizers.pop()) await runner.call(fn.pc, [fn.arg]);
  state.phase = "Guest exited";
  options.report(report.snapshot(true));
  options.diagnostic(
    exitStatus === 0 ? "info" : "error",
    "guest",
    "Guest exited with status " + exitStatus,
    { exitStatus, calls: state.calls },
  );
  return { exitStatus, calls: state.calls };
}

/** Reports the run's first fault; a fault at a deferred import's page names that import. */
function failure(options: ResolvedOptions, report: GuestReport, error: unknown): unknown {
  const { signal, diagnostic } = options;
  report.captureFault(error);
  const fault = report.state.firstFault;
  if (fault) {
    const message = signal?.aborted ? "Guest stopped" : fault.fault.message;
    diagnostic(signal?.aborted ? "info" : "error", "guest", message, {
      phase: fault.phase,
      pc: fault.registers["pc"],
      lr: fault.registers["lr"],
      threadId: fault.threadId,
      fault: fault.fault,
    });
    if (fault.fault.symbol)
      return new Error(message + " [" + fault.fault.symbol + "]", { cause: error });
  }
  return error;
}

/** Runs an iOS application's executable until it exits, faults or `signal` stops it. */
export async function runGuest(
  ipa: IpaArchive,
  runtimeOptions: RuntimeOptions = {},
): Promise<GuestResult> {
  const options = resolveOptions(runtimeOptions);
  const state = new RunState(),
    report = new GuestReport(state, options.report, options.diagnostic),
    resources: Resources = {};
  const stopHeartbeat = report.heartbeat();
  try {
    const executable = await openExecutable(ipa, options, report);
    const linked = await assemble(ipa, options, report, executable, resources);
    await openFiles(linked, options.signal);
    installObjc(report, linked);
    linked.context.runner.begin(linked.startup);
    const { cpu } = executable;
    if ("hostHandler" in cpu) cpu.hostHandler = linked.calls.hostInPlace;
    return await execute(report, linked);
  } catch (error) {
    throw failure(options, report, error);
  } finally {
    stopHeartbeat();
    await release(state, resources);
  }
}
