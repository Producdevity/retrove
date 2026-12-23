import { SkClass } from "../constants";
import type { SkHost } from "../host";
import type { Rasterizer } from "../render/rasters";
import { ViewSurface } from "../render/surface";
import type { Extent } from "./scene-space";
import { ViewState } from "./view-state";

/** The state behind every SKView, and the canvases they draw into. */
export class Views {
  readonly #views = new Map<number, ViewState>();
  constructor(
    private readonly host: SkHost,
    private readonly rasterizer: Rasterizer,
  ) {}

  of(pointer: number): ViewState {
    let view = this.#views.get(pointer);
    if (!view) {
      if (!this.host.isKind(pointer, SkClass.View))
        this.host.invalid("The object is not an SKView");
      view = new ViewState(pointer);
      this.#views.set(pointer, view);
    }
    return view;
  }
  peek(pointer: number): ViewState | undefined {
    return this.#views.get(pointer);
  }
  forget(pointer: number): void {
    this.#views.delete(pointer);
  }
  /** A view's canvas, made when it is first needed; there is none without a page. */
  surface(view: ViewState): ViewSurface | undefined {
    const { core } = this.host;
    const document = core.options.mediaHost?.ownerDocument;
    if (!view.surface && document)
      view.surface = new ViewSurface(document, this.rasterizer, core.late.input().screenScale);
    // Only from now on does the compositor look for these canvases.
    core.late.bindings.viewSurfaces ??= (pointer) => this.#views.get(pointer)?.surface?.canvas;
    return view.surface;
  }
  async render(view: ViewState, extent: Extent): Promise<void> {
    if (extent.width <= 0 || extent.height <= 0) return;
    const surface = this.surface(view),
      { scene, running, stale } = view;
    if (surface && scene && stale)
      await this.host.core.late.bindings.filterNodes?.(
        running ? [scene, running.outgoing] : [scene],
        surface,
        extent,
      );
    await surface?.render(view, extent);
  }
}
