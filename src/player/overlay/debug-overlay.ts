import { Gauge, gauges as shared, type Gauges } from "../../runtime/diagnostics/gauges";
import { FrameGraph } from "./graph";
import {
  isOverlayItem,
  OverlayItem,
  readItems,
  readShown,
  saveItems,
  saveShown,
  type OverlayItems,
} from "./items";
import { overlayText, trackedBytes } from "./text";

const REFRESH_MS = 500;
const MILLISECONDS = 1000;
const PERCENT = 100;
const MESSAGE_CHARACTERS = 72;

export interface OverlayMessage {
  readonly level: string;
  readonly area: string;
  readonly message: string;
}
export interface OverlayElements {
  readonly panel: HTMLElement;
  readonly text: HTMLElement;
  readonly graph: HTMLCanvasElement;
  readonly button: HTMLButtonElement;
  readonly shown: HTMLInputElement;
  /** Holds a checkbox for each item, with the item as its value. */
  readonly choices: HTMLElement;
}
interface Sample {
  readonly at: number;
  readonly frames: number;
  readonly cpuMs: number;
}
/** Chrome's non-standard heap size; Safari has no equivalent. */
function jsHeapBytes(): number | undefined {
  const memory: unknown = Reflect.get(performance, "memory");
  if (typeof memory !== "object" || memory === null) return undefined;
  const used: unknown = Reflect.get(memory, "usedJSHeapSize");
  return typeof used === "number" ? used : undefined;
}

/**
 * Live performance and memory figures over the game. It never takes input or focus, and it only
 * does work while shown: two updates a second from figures the runtime keeps anyway.
 */
export class DebugOverlay {
  #timer: ReturnType<typeof setInterval> | undefined;
  #last: Sample | undefined;
  #peak = 0;
  #warnings = 0;
  #errors = 0;
  #latest = "";
  #items: OverlayItems = readItems();
  #graph: FrameGraph | undefined;
  constructor(
    private readonly elements: OverlayElements,
    private readonly gauges: Gauges = shared,
  ) {
    const { shown, choices } = elements,
      boxes = choices.querySelectorAll<HTMLInputElement>("input");
    for (const box of boxes) box.checked = isOverlayItem(box.value) && this.#items.has(box.value);
    choices.addEventListener("change", () => {
      this.#items = new Set(
        [...boxes].flatMap(({ checked, value }) => (checked && isOverlayItem(value) ? value : [])),
      );
      saveItems(this.#items);
      if (this.#timer !== undefined) this.render();
    });
    shown.addEventListener("change", () => {
      saveShown(shown.checked);
      this.show(shown.checked);
    });
    this.show(readShown());
  }
  /** Counts warnings and errors so the overlay can show them as they happen. */
  record(entry: OverlayMessage): void {
    if (entry.level === "warn") this.#warnings++;
    else if (entry.level === "error") this.#errors++;
    else return;
    this.#latest = `[${entry.area}] ${entry.message}`.slice(0, MESSAGE_CHARACTERS);
  }
  private show(visible: boolean): void {
    const { panel, button, shown } = this.elements;
    shown.checked = visible;
    button.classList.toggle("on", visible);
    clearInterval(this.#timer);
    this.#timer = this.#last = undefined;
    if (visible) {
      this.render();
      this.#timer = setInterval(() => this.render(), REFRESH_MS);
    } else panel.hidden = true;
  }
  private rates(): { fps: number; cpu: number } {
    const now: Sample = {
      at: performance.now(),
      frames: this.gauges.value(Gauge.PresentedFrames),
      cpuMs: this.gauges.value(Gauge.GuestCpuMs),
    };
    const last = this.#last;
    this.#last = now;
    const elapsed = last ? now.at - last.at : 0;
    if (!last || elapsed <= 0) return { fps: 0, cpu: 0 };
    return {
      fps: ((now.frames - last.frames) * MILLISECONDS) / elapsed,
      cpu: ((now.cpuMs - last.cpuMs) * PERCENT) / elapsed,
    };
  }
  private render(): void {
    const { panel, text, graph } = this.elements,
      items = this.#items,
      drawn = items.has(OverlayItem.Graph);
    panel.hidden = !items.size;
    graph.hidden = !drawn;
    const heap = jsHeapBytes(),
      frames = drawn || items.has(OverlayItem.FrameTime) ? this.gauges.frameTimes() : [];
    this.#peak = Math.max(this.#peak, trackedBytes(this.gauges, heap));
    text.textContent = overlayText(items, this.gauges, {
      ...this.rates(),
      ...{ frames, heap, peak: this.#peak },
      ...{ warnings: this.#warnings, errors: this.#errors, latest: this.#latest },
    });
    if (drawn) (this.#graph ??= new FrameGraph(graph)).draw(frames);
  }
}
