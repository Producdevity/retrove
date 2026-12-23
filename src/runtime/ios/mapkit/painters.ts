import type { ViewPainter } from "../objc/late-bindings";
import { floatWords, type MapHost } from "./host";

/** The views of the map that draw themselves. */
export class Painters {
  readonly #painters = new Map<number, ViewPainter>();
  constructor(private readonly host: MapHost) {
    const { late, ownership } = host.core;
    late.bindings.viewPainters = (view) => this.#painters.get(view);
    ownership.onDestroy((view) => void this.#painters.delete(view));
  }
  /** Draws the view with `paint`, at the resolution of the screen. */
  async set(view: number, paint: ViewPainter): Promise<void> {
    const { host } = this;
    this.#painters.set(view, paint);
    const scale = host.core.late.input().screenScale;
    await host.send(view, "setContentScaleFactor:", floatWords(scale));
  }
}
