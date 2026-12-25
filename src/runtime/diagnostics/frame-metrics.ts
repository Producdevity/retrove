export const FrameMetricLimit = { Samples: 120, TargetFps: 30 };
const MILLISECONDS_PER_SECOND = 1000;
const MEDIAN = 0.5;
const HIGH_PERCENTILE = 0.95;
interface Counters {
  readonly at: number;
  readonly cpuMs: number;
  readonly graphicsMs: number;
  readonly yieldMs: number;
  /** GL time of the graphics worker's own thread, in parallel with the main thread. */
  readonly workerGraphicsMs?: number;
}
interface Sample {
  readonly frameMs: number;
  readonly cpuMs: number;
  readonly graphicsMs: number;
  readonly yieldMs: number;
  readonly otherMs: number;
  readonly workerGraphicsMs: number | undefined;
}
interface Distribution {
  readonly mean: number;
  readonly median: number;
  readonly p95: number;
  readonly maximum: number;
}
function distribution(values: number[]): Distribution {
  values.sort((left, right) => left - right);
  const percentile = (fraction: number): number =>
    values[Math.max(0, Math.ceil(values.length * fraction) - 1)] ?? 0;
  return {
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    median: percentile(MEDIAN),
    p95: percentile(HIGH_PERCENTILE),
    maximum: values.at(-1) ?? 0,
  };
}
export class FrameMetrics {
  private previous: Counters | undefined;
  private readonly samples: Sample[] = [];
  present(counters: Counters): void {
    if (!Object.values(counters).every((value) => Number.isFinite(value) && value >= 0)) return;
    const previous = this.previous;
    this.previous = { ...counters };
    if (!previous) return;
    const frameMs = counters.at - previous.at;
    const cpuMs = counters.cpuMs - previous.cpuMs;
    const graphicsMs = counters.graphicsMs - previous.graphicsMs;
    const yieldMs = counters.yieldMs - previous.yieldMs;
    // Guest CPU time is partly an estimate, so that of a single frame can be negative.
    if (frameMs < 0 || graphicsMs < 0 || yieldMs < 0) {
      this.samples.length = 0;
      return;
    }
    if (!frameMs) return;
    this.samples.push({
      frameMs,
      cpuMs,
      graphicsMs,
      yieldMs,
      otherMs: Math.max(0, frameMs - cpuMs - graphicsMs - yieldMs),
      workerGraphicsMs:
        counters.workerGraphicsMs === undefined || previous.workerGraphicsMs === undefined
          ? undefined
          : counters.workerGraphicsMs - previous.workerGraphicsMs,
    });
    if (this.samples.length > FrameMetricLimit.Samples) this.samples.shift();
  }
  frameTimes(): readonly number[] {
    return this.samples.map((sample) => sample.frameMs);
  }
  snapshot():
    | {
        readonly frames: number;
        readonly durationMs: number;
        readonly fps: number;
        readonly withinBudget: number;
        readonly frameMs: Distribution;
        readonly guestCpuMs: Distribution;
        readonly graphicsImportMs: Distribution;
        readonly yieldWaitMs: Distribution;
        readonly otherMs: Distribution;
        readonly workerGraphicsMs?: Distribution;
      }
    | undefined {
    if (!this.samples.length) return undefined;
    const durationMs = this.samples.reduce((sum, sample) => sum + sample.frameMs, 0);
    const budget = MILLISECONDS_PER_SECOND / FrameMetricLimit.TargetFps;
    return {
      frames: this.samples.length,
      durationMs,
      fps: (this.samples.length * MILLISECONDS_PER_SECOND) / durationMs,
      withinBudget: this.samples.filter((sample) => sample.frameMs <= budget).length,
      frameMs: distribution(this.samples.map((sample) => sample.frameMs)),
      guestCpuMs: distribution(this.samples.map((sample) => sample.cpuMs)),
      graphicsImportMs: distribution(this.samples.map((sample) => sample.graphicsMs)),
      yieldWaitMs: distribution(this.samples.map((sample) => sample.yieldMs)),
      otherMs: distribution(this.samples.map((sample) => sample.otherMs)),
      ...this.#worker(),
    };
  }
  #worker(): { workerGraphicsMs?: Distribution } {
    const values = this.samples.flatMap((sample) =>
      sample.workerGraphicsMs === undefined ? [] : [sample.workerGraphicsMs],
    );
    return values.length ? { workerGraphicsMs: distribution(values) } : {};
  }
}
