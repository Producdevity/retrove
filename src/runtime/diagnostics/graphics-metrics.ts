import { FrameMetricLimit } from "./frame-metrics";

export const GraphicsMetricOperation = { Present: "EAGL presentation" };
const OPERATION_LIMIT = 256;
const SNAPSHOT_LIMIT = 12;
/** One GL function's cost in the frame being drawn, in each of the last frames, and in all of those. */
class Operation {
  readonly #calls = new Uint32Array(FrameMetricLimit.Samples);
  readonly #milliseconds = new Float64Array(FrameMetricLimit.Samples);
  #frameCalls = 0;
  #frameMilliseconds = 0;
  calls = 0;
  milliseconds = 0;
  add(milliseconds: number): void {
    this.#frameCalls++;
    this.#frameMilliseconds += milliseconds;
  }
  /** Files the frame just drawn in place of the oldest one. */
  present(frame: number): void {
    this.calls += this.#frameCalls - (this.#calls[frame] ?? 0);
    this.milliseconds += this.#frameMilliseconds - (this.#milliseconds[frame] ?? 0);
    this.#calls[frame] = this.#frameCalls;
    this.#milliseconds[frame] = this.#frameMilliseconds;
    this.#frameCalls = 0;
    this.#frameMilliseconds = 0;
  }
}
export class GraphicsMetrics {
  readonly #operations = new Map<string, Operation>();
  #presented = 0;
  record(name: string, milliseconds: number): void {
    if (!Number.isFinite(milliseconds) || milliseconds < 0) return;
    let operation = this.#operations.get(name);
    if (!operation) {
      if (this.#operations.size >= OPERATION_LIMIT) return;
      operation = new Operation();
      this.#operations.set(name, operation);
    }
    operation.add(milliseconds);
  }
  present(): void {
    const frame = this.#presented++ % FrameMetricLimit.Samples;
    for (const operation of this.#operations.values()) operation.present(frame);
  }
  snapshot(): {
    readonly frames: number;
    readonly operations: readonly {
      readonly name: string;
      readonly callsPerFrame: number;
      readonly millisecondsPerFrame: number;
    }[];
  } {
    const frames = Math.min(this.#presented, FrameMetricLimit.Samples);
    return {
      frames,
      operations: [...this.#operations]
        .filter(([, operation]) => operation.calls > 0)
        .sort((left, right) => right[1].milliseconds - left[1].milliseconds)
        .slice(0, SNAPSHOT_LIMIT)
        .map(([name, operation]) => ({
          name,
          callsPerFrame: operation.calls / frames,
          millisecondsPerFrame: Math.max(0, operation.milliseconds / frames),
        })),
    };
  }
}
