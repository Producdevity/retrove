import { DiagnosticRecorder, type RunExit } from "../../runtime/diagnostics/diagnostics";
import type { ReportStorage } from "../session-store";

const HASH_REPEATS = 4;
export const EXECUTABLE = "3b1f8a02c4d5e6f7".repeat(HASH_REPEATS);
export const FAULT = "Guest CPU fault at 0x80000000: Invalid instruction fetch (unmapped)";
export const METADATA = {
  build: "retrove-abc1234",
  bundleId: "com.example.birds",
  version: "1.4.0",
  system: "Safari 17.5 on iPhone, iOS 17.5",
  browser: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Safari/604.1",
};
export interface Sample {
  readonly name?: string;
  readonly metadata?: Record<string, unknown>;
  readonly end?: RunExit;
  readonly message?: string;
  readonly record?: (recorder: DiagnosticRecorder) => void;
}

/** A report for tests, written by the same recorder as a real one. */
export function sampleReport(sample: Sample = {}): string {
  const recorder = new DiagnosticRecorder({ storage: null });
  recorder.start(sample.name ?? "Angry Birds", { ...METADATA, ...sample.metadata });
  recorder.event("info", "executable", "Executable hashed", EXECUTABLE);
  sample.record?.(recorder);
  if (sample.end) recorder.finish(sample.end, sample.message ?? `${FAULT} [_absent]`);
  return recorder.text();
}
export function memoryStorage(): ReportStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}
