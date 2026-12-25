import { Gauge, type Gauges } from "../../runtime/diagnostics/gauges";
import { OverlayItem, type OverlayItems } from "./items";

const MEBIBYTE = 1_048_576;
const LABEL_WIDTH = 9;
const VALUE_WIDTH = 8;

/** Figures the overlay works out itself, from one refresh to the next. */
export interface OverlayFigures {
  readonly fps: number;
  readonly cpu: number;
  /** The milliseconds each of the last frames took. */
  readonly frames: readonly number[];
  readonly peak: number;
  readonly heap: number | undefined;
  readonly warnings: number;
  readonly errors: number;
  readonly latest: string;
}
function megabytes(bytes: number): string {
  return `${(bytes / MEBIBYTE).toFixed(1)} MB`;
}
function row(label: string, value: string, note = ""): string {
  return `${label.padEnd(LABEL_WIDTH)}${value.padStart(VALUE_WIDTH)}${note ? `  ${note}` : ""}`;
}
/** The memory Retrove knows it uses, in bytes. */
export function trackedBytes(gauges: Gauges, heap = 0): number {
  return [
    Gauge.WasmMemoryBytes,
    Gauge.TranslatedCodeBytes,
    Gauge.GpuTextureBytes,
    Gauge.GpuBufferBytes,
    Gauge.GpuRenderbufferBytes,
    Gauge.FileCacheBytes,
  ].reduce((sum, gauge) => sum + gauges.value(gauge), heap);
}
function frameTime(frames: readonly number[]): string {
  if (!frames.length) return row("Frame", "n/a");
  const mean = frames.reduce((sum, value) => sum + value, 0) / frames.length;
  return row("Frame", `${mean.toFixed(1)} ms`, `slowest ${Math.max(...frames).toFixed(1)} ms`);
}
function memoryDetails(gauges: Gauges, heap: number | undefined): string[] {
  const value = (gauge: Gauge): number => gauges.value(gauge),
    size = (gauge: Gauge): string => megabytes(value(gauge));
  return [
    row(
      "Wasm",
      size(Gauge.WasmMemoryBytes),
      `guest ${size(Gauge.GuestMappedBytes)}, peak ${size(Gauge.GuestMappedPeak)}`,
    ),
    row(
      "Code",
      size(Gauge.TranslatedCodeBytes),
      `${value(Gauge.TranslatedFunctions)} fn, ${value(Gauge.CodeFlushes)} flushes, ahead ${value(Gauge.AotPrepared)}/${value(Gauge.AotChunks)}`,
    ),
    row("Textures", size(Gauge.GpuTextureBytes)),
    row("Buffers", size(Gauge.GpuBufferBytes), `render ${size(Gauge.GpuRenderbufferBytes)}`),
    row("Files", size(Gauge.FileCacheBytes)),
    row("JS heap", heap === undefined ? "n/a" : megabytes(heap)),
  ];
}
/** The lines of the chosen items. */
export function overlayText(items: OverlayItems, gauges: Gauges, figures: OverlayFigures): string {
  const { heap } = figures,
    lines: string[] = [];
  if (items.has(OverlayItem.Fps)) lines.push(row("FPS", figures.fps.toFixed(1)));
  if (items.has(OverlayItem.FrameTime)) lines.push(frameTime(figures.frames));
  if (items.has(OverlayItem.Cpu))
    lines.push(
      row("Game CPU", `${figures.cpu.toFixed(0)}%`, `threads ${gauges.value(Gauge.GuestThreads)}`),
    );
  if (items.has(OverlayItem.Memory))
    lines.push(
      row("Memory", megabytes(trackedBytes(gauges, heap)), `peak ${megabytes(figures.peak)}`),
    );
  if (items.has(OverlayItem.MemoryDetails)) lines.push(...memoryDetails(gauges, heap));
  if (items.has(OverlayItem.Warnings)) {
    lines.push(`Warnings ${figures.warnings}  errors ${figures.errors}`);
    if (figures.latest) lines.push(figures.latest);
  }
  return lines.join("\n");
}
