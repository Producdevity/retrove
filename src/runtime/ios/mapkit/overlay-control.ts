import type { RasterContext } from "../../graphics/core-graphics/bitmap-context";
import { createRaster } from "../../graphics/core-graphics/bitmap-context";
import { floatFromBits } from "../abi/scalars";
import { HALF, MapClass, MapType } from "./constants";
import { drawGrid } from "./grid";
import { floatWords, type MapHost } from "./host";
import { intersection, intersects, inset, offset, isNull } from "./map-rect";
import type { Maps, MapState, PlacedOverlay } from "./map-state";
import { boundingRect, type Renderings } from "./overlay-rendering";
import { radians, WORLD, WORLD_RECT } from "./projection";
import { argumentWords, rectDoubles } from "./values";

/** How far outside its rectangle an overlay's lines may reach, in screen points. */
const REACH = 64;
/** The world repeats past the 180th meridian. */
const COPIES = [-WORLD, 0, WORLD];

/** The overlays of maps: their renderers, and drawing them over the grid. */
export class OverlayControl {
  constructor(
    private readonly host: MapHost,
    private readonly maps: Maps,
    private readonly renderings: Renderings,
  ) {}

  #ofRenderer(renderer: number): MapState | undefined {
    return this.maps
      .all()
      .find(({ overlays }) => overlays.some((each) => each.renderer === renderer));
  }
  async redraw(renderer: number): Promise<void> {
    const state = this.#ofRenderer(renderer);
    if (state) await this.maps.redraw(state);
  }

  /** Puts an overlay among those of its level, at the end or at an index among all. */
  insert(state: MapState, overlay: number, level: number, index = state.overlays.length): void {
    if (!overlay) this.host.invalid("An overlay cannot be nil");
    if (state.overlays.some((each) => each.overlay === overlay)) return;
    const entry: PlacedOverlay = {
      overlay: this.host.retain(overlay),
      level,
      renderer: 0,
      isView: false,
      asked: false,
    };
    state.overlays.splice(Math.min(index, state.overlays.length), 0, entry);
    this.#sort(state);
  }
  async remove(state: MapState, overlay: number): Promise<void> {
    const index = state.overlays.findIndex((each) => each.overlay === overlay);
    const [entry] = index < 0 ? [] : state.overlays.splice(index, 1);
    if (!entry) return;
    await this.#drop(entry);
    await this.maps.redraw(state);
  }
  exchange(state: MapState, first: number, second: number): void {
    const { overlays } = state,
      [a, b] = [overlays[first], overlays[second]];
    if (!a || !b) return;
    [a.level, b.level] = [b.level, a.level];
    overlays[first] = b;
    overlays[second] = a;
  }
  #sort(state: MapState): void {
    state.overlays = state.overlays.toSorted((a, b) => a.level - b.level);
  }
  async #drop({ overlay, renderer }: PlacedOverlay): Promise<void> {
    if (renderer) await this.host.release(renderer);
    await this.host.release(overlay);
  }
  async close(state: MapState): Promise<void> {
    for (const entry of state.overlays.splice(0)) await this.#drop(entry);
  }

  /** Asks the delegate for the renderers of new overlays. */
  async prepare(state: MapState): Promise<void> {
    const { host, maps } = this;
    const made: PlacedOverlay[] = [];
    for (const entry of [...state.overlays]) {
      if (entry.asked || !state.delegate) continue;
      entry.asked = true;
      const renderer =
        (await maps.tell(state, "mapView:rendererForOverlay:", [entry.overlay])) ||
        (await maps.tell(state, "mapView:viewForOverlay:", [entry.overlay]));
      if (!renderer || !state.overlays.includes(entry)) continue;
      entry.renderer = host.retain(renderer);
      entry.isView = host.isKind(renderer, MapClass.OverlayView);
      made.push(entry);
    }
    if (!made.length) return;
    for (const [isView, selector] of [
      [false, "mapView:didAddOverlayRenderers:"],
      [true, "mapView:didAddOverlayViews:"],
    ] as const) {
      const renderers = made.filter(
        (entry) => entry.isView === isView && state.overlays.includes(entry),
      );
      if (renderers.length)
        await maps.tell(state, selector, [host.array(renderers.map(({ renderer }) => renderer))]);
    }
    await maps.redraw(state);
  }

  /** Draws the grid of a map without tiles and the overlays on it. */
  async draw(state: MapState, canvas: RasterContext): Promise<void> {
    drawGrid(canvas, state.viewport, state.mapType !== MapType.Standard);
    for (const entry of [...state.overlays]) {
      if (!entry.renderer || !state.overlays.includes(entry)) continue;
      // The app may remove the overlay while its renderer draws.
      this.host.retain(entry.renderer);
      try {
        await this.#drawEntry(state, entry, canvas);
      } finally {
        await this.host.release(entry.renderer);
      }
    }
  }
  async #drawEntry(state: MapState, entry: PlacedOverlay, canvas: RasterContext): Promise<void> {
    const alpha = floatFromBits(
      entry.isView
        ? await this.host.object(entry.renderer, "alpha")
        : this.renderings.get(entry.renderer).alpha,
    );
    if (alpha <= 0) return;
    if (alpha >= 1) await this.#drawOverlay(state, entry, canvas);
    else await this.#drawFaded(state, entry, canvas, alpha);
  }
  /** An overlay that lets the map through fades as a whole, not line by line. */
  async #drawFaded(
    state: MapState,
    entry: PlacedOverlay,
    canvas: RasterContext,
    alpha: number,
  ): Promise<void> {
    const { width, height } = canvas.canvas,
      layer = createRaster(width, height);
    layer.setTransform(canvas.getTransform());
    await this.#drawOverlay(state, entry, layer);
    canvas.save();
    canvas.globalAlpha *= alpha;
    canvas.setTransform(1, 0, 0, 1, 0, 0);
    canvas.drawImage(layer.canvas, 0, 0);
    canvas.restore();
  }
  async #drawOverlay(
    state: MapState,
    { overlay, renderer }: PlacedOverlay,
    canvas: RasterContext,
  ): Promise<void> {
    const { host } = this,
      graphics = host.graphics(),
      { viewport } = state,
      { origin } = this.renderings.get(renderer);
    if (!graphics) return;
    const bounds = await boundingRect(host, overlay),
      reach = REACH / viewport.scale;
    if (isNull(bounds)) return;
    for (const shift of COPIES) {
      const visible = offset(viewport.rect, -shift, 0);
      if (!intersects(inset(bounds, -reach, -reach), visible)) continue;
      const shown = intersection(visible, WORLD_RECT);
      if (isNull(shown)) continue;
      const area = argumentWords(rectDoubles(shown)),
        [scale = 0] = floatWords(viewport.scale);
      canvas.save();
      placeOrigin(canvas, state, origin.x + shift, origin.y);
      await graphics.withContext(canvas, async () => {
        const context = Number(graphics.funcs._UIGraphicsGetCurrentContext?.(() => 0));
        if (await host.object(renderer, "canDrawMapRect:zoomScale:", [...area, scale]))
          await host.send(renderer, "drawMapRect:zoomScale:inContext:", [...area, scale, context]);
      });
      canvas.restore();
    }
  }
}

/** Scales a canvas to map points that start at a point of the world. */
function placeOrigin(canvas: RasterContext, { viewport }: MapState, x: number, y: number): void {
  const { center, scale, heading, width, height } = viewport;
  const angle = -radians(heading),
    sine = Math.sin(angle) * scale,
    cosine = Math.cos(angle) * scale;
  const [east, south] = [x - center.x, y - center.y];
  canvas.transform(
    cosine,
    sine,
    -sine,
    cosine,
    width * HALF + east * cosine - south * sine,
    height * HALF + east * sine + south * cosine,
  );
}
