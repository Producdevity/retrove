import { runJob, type TranslationJob } from "../translation/translation-job";
import type { TranslatedFunction } from "../translation/translation-types";

export const TranslationMessage = { Translate: "translate", Translated: "translated" } as const;

/** Main thread to worker: translate and compile this job for the code the worker asked for. */
export interface TranslateMessage {
  readonly type: typeof TranslationMessage.Translate;
  readonly job: TranslationJob;
}
/** A module a worker compiled, with what the main thread needs to give it slots and label tables. */
export interface WorkerModule {
  readonly module: WebAssembly.Module;
  readonly functions: readonly TranslatedFunction[];
  readonly wasmBytes: number;
  readonly unsupported: number;
  readonly translateMs: number;
  readonly compileMs: number;
}
/** Worker to main thread: the compiled module, or why translating failed. */
export type TranslatedMessage = { readonly type: typeof TranslationMessage.Translated } & (
  | { readonly code: WorkerModule }
  | { readonly error: string }
);

/**
 * Translates and compiles a job on an execution worker. Executable code is read from shared guest
 * memory, as the main thread reads it; other code arrives as snapshots inside the job.
 */
export function translateOnWorker(
  job: TranslationJob,
  read32: (address: number) => number,
): TranslatedMessage {
  try {
    const code = job.code,
      { translation, elapsedMs } = runJob(job, (address) =>
        code && address >= code.start && address < code.end ? read32(address) : undefined,
      );
    const compiled = performance.now(),
      module = new WebAssembly.Module(translation.wasm);
    return {
      type: TranslationMessage.Translated,
      code: {
        module,
        functions: translation.functions,
        wasmBytes: translation.wasm.length,
        unsupported: translation.statistics.unsupported,
        translateMs: elapsedMs,
        compileMs: performance.now() - compiled,
      },
    };
  } catch (error) {
    return { type: TranslationMessage.Translated, error: String(error) };
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
const integer = (value: unknown): value is number => Number.isInteger(value);
function translationJob(value: unknown): value is TranslationJob {
  return (
    record(value) &&
    Array.isArray(value.functions) &&
    Array.isArray(value.entries) &&
    value.labels instanceof Map &&
    record(value.layout) &&
    integer(value.stopPC) &&
    Array.isArray(value.pages) &&
    typeof value.shared === "boolean" &&
    typeof value.simd === "boolean"
  );
}
function translatedFunction(value: unknown): value is TranslatedFunction {
  return (
    record(value) &&
    integer(value.start) &&
    integer(value.end) &&
    typeof value.exportName === "string" &&
    integer(value.labelAddress) &&
    value.labels instanceof Int32Array &&
    Array.isArray(value.exits) &&
    value.exits.every(integer)
  );
}
function workerModule(value: unknown): value is WorkerModule {
  return (
    record(value) &&
    value.module instanceof WebAssembly.Module &&
    Array.isArray(value.functions) &&
    value.functions.every(translatedFunction) &&
    integer(value.wasmBytes) &&
    integer(value.unsupported) &&
    typeof value.translateMs === "number" &&
    typeof value.compileMs === "number"
  );
}
export function isTranslateMessage(value: unknown): value is TranslateMessage {
  return record(value) && value.type === TranslationMessage.Translate && translationJob(value.job);
}
/** Stands in for a worker message the main thread could not read (`messageerror`). */
export const UNREADABLE_TRANSLATION: TranslatedMessage = {
  type: TranslationMessage.Translated,
  error: "A message from the execution worker could not be read.",
};
/**
 * A worker's reply as the main thread acts on it: a malformed reply becomes an error, so the main
 * thread translates the code itself. Undefined for messages that are no translation reply.
 */
export function translatedReply(value: unknown): TranslatedMessage | undefined {
  if (isTranslatedMessage(value)) return value;
  if (!record(value) || value.type !== TranslationMessage.Translated) return undefined;
  return { type: TranslationMessage.Translated, error: "A malformed translation reply arrived." };
}
/**
 * A translation request as a worker acts on it: `job` is undefined when the message was malformed,
 * which the worker answers with an error. Undefined for messages that are no translation request.
 */
export function translationRequest(
  value: unknown,
): { readonly job: TranslationJob | undefined } | undefined {
  if (isTranslateMessage(value)) return { job: value.job };
  return record(value) && value.type === TranslationMessage.Translate
    ? { job: undefined }
    : undefined;
}
export function isTranslatedMessage(value: unknown): value is TranslatedMessage {
  return (
    record(value) &&
    value.type === TranslationMessage.Translated &&
    (workerModule(value.code) || typeof value.error === "string")
  );
}
