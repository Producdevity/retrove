import {
  displayPlacement,
  percent,
  type Inherited,
  type Pass,
  type StyleCache,
  transitionStyle,
} from "./image-placement";
import type { ImageViewData } from "./image-types";

const PLACED_STYLE =
  "position:absolute;pointer-events:none;background:transparent;transform-origin:0 0";

/** Places the canvases some views draw into by themselves, above the view and below its subviews. */
export class ViewSurfaces {
  readonly #placed = new Map<number, HTMLElement>();
  /** The views placed since the last `removeStale`. */
  readonly #shown = new Set<number>();
  constructor(
    private readonly media: () => HTMLElement | undefined,
    private readonly styles: StyleCache,
  ) {}

  place(
    pass: Pass,
    surface: HTMLElement,
    view: number,
    state: ImageViewData,
    inherited: Inherited,
    clip: string,
  ): void {
    if (this.#placed.get(view) !== surface) {
      this.remove(view);
      surface.style.cssText = PLACED_STYLE;
      this.media()?.append(surface);
      this.#placed.set(view, surface);
    }
    const [bx, by, vw, vh] = state.bounds,
      [, , w, h] = pass.screen;
    const placement = pass.toDisplay
      ? displayPlacement(pass, pass.toDisplay, view, [bx, by], clip)
      : { x: inherited.x, y: inherited.y, matrix: "", clipPath: clip };
    const { styles } = this;
    styles.apply(surface, "clipPath", placement.clipPath);
    styles.apply(surface, "transition", transitionStyle(inherited));
    styles.apply(surface, "left", percent(placement.x, w));
    styles.apply(surface, "top", percent(placement.y, h));
    styles.apply(surface, "width", percent(vw, w));
    styles.apply(surface, "height", percent(vh, h));
    styles.apply(surface, "transform", placement.matrix);
    styles.apply(surface, "opacity", String(inherited.alpha));
    styles.apply(surface, "zIndex", String(pass.order++));
    this.#shown.add(view);
  }
  remove(view: number): void {
    this.#placed.get(view)?.remove();
    this.#placed.delete(view);
  }
  /** Takes out the canvases of views that are no longer shown. */
  removeStale(): void {
    for (const view of this.#placed.keys()) if (!this.#shown.has(view)) this.remove(view);
    this.#shown.clear();
  }
  close(): void {
    for (const view of this.#placed.keys()) this.remove(view);
  }
}
