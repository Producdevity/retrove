import type { Point } from "../uikit/touch/view-data";
import { MapClass, MapType, Tracking } from "./constants";
import type { MapHost } from "./host";
import { rectForRegion, type MapPoint, type MapRect } from "./projection";
import { Viewport } from "./viewport";

/** What a map shows before an app chooses: the contiguous United States, as in the US. */
const FIRST_REGION = {
  center: { latitude: 37.132_84, longitude: -95.785_58 },
  latitudeDelta: 61.2,
  longitudeDelta: 56.25,
};
/** Stands in for the size of a map that has none yet, so that its region can be set and read. */
const UNSIZED_WIDTH = 320;
const UNSIZED_HEIGHT = 480;
const UNSIZED: Point = [UNSIZED_WIDTH, UNSIZED_HEIGHT];

export interface PlacedAnnotation {
  /** Retained by the map. */
  readonly annotation: number;
  /** Where it was when its coordinate last changed. */
  point: MapPoint;
  /** The view on the map, which its superview retains, or nil while none is needed. */
  view: number;
}
export interface PlacedOverlay {
  /** Retained by the map. */
  readonly overlay: number;
  level: number;
  /** The retained MKOverlayRenderer or MKOverlayView. */
  renderer: number;
  isView: boolean;
  /** The delegate was asked for a renderer. */
  asked: boolean;
}
/** A change of the region that takes time: an animation, or a map that slides to a stop. */
export interface Motion {
  readonly start: number;
  readonly seconds: number;
  readonly at: (seconds: number) => Viewport;
  readonly animated: boolean;
}
export type MapFlag =
  | "zoomEnabled"
  | "scrollEnabled"
  | "rotateEnabled"
  | "pitchEnabled"
  | "showsPointsOfInterest"
  | "showsBuildings";

/** What an MKMapView keeps beside its UIView data. */
export class MapState {
  viewport: Viewport;
  /** What the app asked to see, which a new size of the map fits again. */
  wanted: MapRect | undefined = rectForRegion(FIRST_REGION);
  sized = false;
  delegate = 0;
  mapType: number = MapType.Standard;
  readonly flags: Record<MapFlag, boolean> = {
    zoomEnabled: true,
    scrollEnabled: true,
    rotateEnabled: true,
    pitchEnabled: true,
    showsPointsOfInterest: true,
    showsBuildings: true,
  };
  /** The subview that draws the map and has the annotation views in it. */
  content = 0;
  annotations: PlacedAnnotation[] = [];
  overlays: PlacedOverlay[] = [];
  /** Retained annotation views that left the map, by reuse identifier. */
  readonly spare = new Map<string, number[]>();
  selected = 0;
  callout = 0;
  motion: Motion | undefined;
  /** The delegate heard that the region will change, and not yet that it did. */
  changing = false;
  /** Gestures in progress. */
  readonly gestures = new Set<number>();
  /** The delegate heard that the map cannot load. */
  loaded = false;
  /** The retained object that hears of annotations that move. */
  observer = 0;
  /** Work on the annotation and overlay views is waiting or running. */
  updating = false;
  stale = false;
  showsUser = false;
  tracking: number = Tracking.None;
  /** The retained MKUserLocation, CLLocationManager and delegate of that manager. */
  user = 0;
  manager = 0;
  listener = 0;

  constructor(readonly pointer: number) {
    this.viewport = Viewport.fitting(UNSIZED, rectForRegion(FIRST_REGION));
  }
  entry(annotation: number): PlacedAnnotation | undefined {
    return this.annotations.find((each) => each.annotation === annotation);
  }
  entryOfView(view: number): PlacedAnnotation | undefined {
    return view ? this.annotations.find((each) => each.view === view) : undefined;
  }
  /** Shows the wanted rectangle, or the same place as before, in a new size. */
  resize(size: Point): void {
    this.viewport = this.wanted
      ? Viewport.fitting(size, this.wanted)
      : this.viewport.with({ size });
    this.sized = true;
  }
}
/** The maps by their view, content view and annotation views. */
export class Maps {
  readonly #states = new Map<number, MapState>();
  readonly #contents = new Map<number, MapState>();
  constructor(private readonly host: MapHost) {}

  get(self: number): MapState {
    let state = this.#states.get(self);
    if (!state) {
      state = new MapState(self);
      this.#states.set(self, state);
    }
    return state;
  }
  all(): readonly MapState[] {
    return [...this.#states.values()];
  }
  isOpen(state: MapState): boolean {
    return this.#states.get(state.pointer) === state;
  }
  ofContent(content: number): MapState | undefined {
    return this.#contents.get(content);
  }
  close(state: MapState): void {
    this.#states.delete(state.pointer);
    this.#contents.delete(state.content);
  }

  /** Follows the size the app gave the map; true when it is another one. */
  async resized(state: MapState): Promise<boolean> {
    const { host } = this;
    const [, , width, height] = await host.bounds(state.pointer);
    const { viewport } = state;
    if (width <= 0 || height <= 0) return false;
    if (state.sized && viewport.width === width && viewport.height === height) return false;
    state.resize([width, height]);
    return true;
  }
  /** The state of a map with a viewport of the map's present size. */
  async measured(self: number): Promise<MapState> {
    const state = this.get(self);
    await this.resized(state);
    return state;
  }
  /** The subview everything on the map is in, below what the app adds to the map. */
  async content(state: MapState): Promise<number> {
    if (state.content) return state.content;
    const { host } = this;
    const content = await host.make(MapClass.Content);
    state.content = content;
    this.#contents.set(content, state);
    await host.send(state.pointer, "insertSubview:atIndex:", [content, 0]);
    await host.release(content);
    return content;
  }
  async redraw({ content }: MapState): Promise<void> {
    if (content) await this.host.send(content, "setNeedsDisplay");
  }
  /** Sends an optional message to the map's delegate, with the map as its first argument. */
  async tell(state: MapState, selector: string, args: number[] = []): Promise<number> {
    const { delegate, pointer } = state;
    if (!this.host.responds(delegate, selector)) return 0;
    return Number(await this.host.send(delegate, selector, [pointer, ...args])) || 0;
  }
}
