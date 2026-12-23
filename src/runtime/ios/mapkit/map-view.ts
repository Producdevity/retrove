import { Argument } from "../objc/host";
import { AnnotationControl } from "./annotation-control";
import type { AnnotationViewOwner, AnnotationViews } from "./annotation-view";
import { installAnnotationViews } from "./annotation-view";
import { Callouts } from "./callout";
import type { Cameras } from "./camera";
import { MAP_ERROR_DOMAIN, MapClass, MapError } from "./constants";
import { floatWords, type MapHost } from "./host";
import { installAnnotationMethods, installOverlayMethods } from "./map-contents";
import { MapGestures } from "./map-gestures";
import { installRegions } from "./map-region";
import { Maps, type MapFlag, type MapState } from "./map-state";
import { OverlayControl } from "./overlay-control";
import { installRenderers, type Renderings } from "./overlay-rendering";
import { Painters } from "./painters";
import { RegionControl } from "./region-control";
import { UserLocations } from "./user-location";

const { View: MAP, Content: CONTENT } = MapClass;
const CALLOUT_INFO_CHANGED = "MKAnnotationCalloutInfoDidChangeNotification";
const LISTENER = "_MKMapCalloutListener";
const CHANGED_SELECTOR = "_mapCalloutInfoChanged:";
const NO_FRAME = [0, 0, 0, 0];
/** UIViewAutoresizingFlexibleWidth and UIViewAutoresizingFlexibleHeight. */
const FLEXIBLE_SIZE = 0b1_0010;
/** Keys of MKMapView in a nib, and the setters that take their values. */
const NIB_KEYS = [
  ["MKMapType", "setMapType:", "decodeIntegerForKey:"],
  ["MKZoomEnabled", "setZoomEnabled:", "decodeBoolForKey:"],
  ["MKScrollEnabled", "setScrollEnabled:", "decodeBoolForKey:"],
  ["MKShowsUserLocation", "setShowsUserLocation:", "decodeBoolForKey:"],
] as const;
const FLAGS: readonly (readonly [MapFlag, getter: string, setter: string])[] = [
  ["zoomEnabled", "isZoomEnabled", "setZoomEnabled:"],
  ["scrollEnabled", "isScrollEnabled", "setScrollEnabled:"],
  ["rotateEnabled", "isRotateEnabled", "setRotateEnabled:"],
  ["pitchEnabled", "isPitchEnabled", "setPitchEnabled:"],
  ["showsPointsOfInterest", "showsPointsOfInterest", "setShowsPointsOfInterest:"],
  ["showsBuildings", "showsBuildings", "setShowsBuildings:"],
];

/** MKMapView: an empty map, since Apple's tiles are not to be had, with all that apps put on it. */
export class MapViews {
  readonly calloutInfoNotification = CALLOUT_INFO_CHANGED;
  readonly renderings: Renderings;
  readonly #maps: Maps;
  readonly #painters: Painters;
  readonly #views: AnnotationViews;
  readonly #callouts: Callouts;
  readonly #annotations: AnnotationControl;
  readonly #overlays: OverlayControl;
  readonly #control: RegionControl;
  readonly #users: UserLocations;
  readonly #gestures: MapGestures;

  constructor(
    private readonly host: MapHost,
    cameras: Cameras,
  ) {
    host.hostClass(MAP, "UIView");
    host.hostClass(CONTENT, "UIView");
    const changed = (state: MapState): void => this.changed(state);
    const maps = (this.#maps = new Maps(host));
    this.#painters = new Painters(host);
    this.#views = installAnnotationViews(host, this.#painters, this.#owner());
    this.#callouts = new Callouts(host, maps, this.#views, this.#painters);
    this.#annotations = new AnnotationControl(host, maps, this.#views, this.#callouts, changed);
    this.renderings = installRenderers(host, (renderer) => this.#overlays.redraw(renderer));
    this.#overlays = new OverlayControl(host, maps, this.renderings);
    this.#control = new RegionControl(host, maps, async (state) => {
      await this.#annotations.reposition(state);
      await maps.redraw(state);
      changed(state);
    });
    this.#users = new UserLocations(host, maps);
    this.#gestures = new MapGestures(
      host,
      maps,
      this.#control,
      this.#annotations,
      this.#views,
      (state, mode) => this.#users.track(state, mode, true),
    );
    installRegions(host, maps, this.#control, cameras);
    installAnnotationMethods(host, maps, this.#control, this.#annotations);
    installOverlayMethods(host, maps, this.#overlays, changed);
    this.#installLifetime();
    this.#installProperties();
    this.#listen();
  }

  /** Apps post a notification when an annotation has another title or subtitle. */
  #listen(): void {
    const { host } = this;
    host.hostClass(LISTENER, "NSObject");
    host.method(LISTENER, false, CHANGED_SELECTOR, async (_self, args) => {
      const annotation = await host.object(args(Argument.First), "object");
      for (const state of this.#maps.all()) {
        const view = state.entry(annotation)?.view;
        if (view) await this.#callouts.refresh(state, view);
      }
    });
    const listener = host.alloc(host.classNamed(LISTENER));
    host.later(async () => {
      const center = await host.create("NSNotificationCenter", "defaultCenter");
      await host.send(center, "addObserver:selector:name:object:", [
        listener,
        host.selector(CHANGED_SELECTOR),
        host.string(CALLOUT_INFO_CHANGED),
        0,
      ]);
    });
  }

  #ofView(view: number): MapState | undefined {
    return this.#maps.all().find((state) => state.entryOfView(view));
  }
  #owner(): AnnotationViewOwner {
    return {
      place: async (view) => {
        const state = this.#ofView(view);
        if (state) await this.#annotations.place(state, view);
      },
      calloutChanged: async (view) => {
        const state = this.#ofView(view);
        if (state) await this.#callouts.refresh(state, view);
      },
      dragged: async (view, next, previous) => {
        const state = this.#ofView(view);
        if (state)
          await this.#maps.tell(state, "mapView:annotationView:didChangeDragState:fromOldState:", [
            view,
            next,
            previous,
          ]);
      },
    };
  }

  /** Brings the views of the map up to date on the next turn of the run loop. */
  changed(state: MapState): void {
    state.stale = true;
    if (state.updating || !this.#maps.isOpen(state)) return;
    const { host } = this;
    state.updating = true;
    host.retain(state.pointer);
    host.later(async () => {
      try {
        state.stale = false;
        await this.#update(state);
      } finally {
        state.updating = false;
        if (state.stale) this.changed(state);
        await host.release(state.pointer);
      }
    });
  }
  async #update(state: MapState): Promise<void> {
    await this.#maps.resized(state);
    if (!state.sized) return;
    await this.#load(state);
    await this.#overlays.prepare(state);
    await this.#annotations.update(state);
  }
  /** Tells the delegate, once the map is on the screen, that no map can be loaded. */
  async #load(state: MapState): Promise<void> {
    const { host } = this,
      maps = this.#maps;
    if (state.loaded || !state.delegate) return;
    if (!(await host.object(state.pointer, "window"))) return;
    state.loaded = true;
    await maps.tell(state, "mapViewWillStartLoadingMap:");
    await maps.tell(state, "mapViewWillStartRenderingMap:");
    await maps.tell(state, "mapViewDidFailLoadingMap:withError:", [
      host.error(MapError.ServerFailure, MAP_ERROR_DOMAIN),
    ]);
    await maps.tell(state, "mapViewDidFinishRenderingMap:fullyRendered:", [0]);
  }

  #installLifetime(): void {
    const { host } = this,
      maps = this.#maps;
    const prepare = async (self: number): Promise<number> => {
      const state = maps.get(self);
      if (state.content) return self;
      const content = await maps.content(state);
      const [, , width, height] = await host.bounds(self);
      await host.send(content, "setFrame:", floatWords(0, 0, width, height));
      await host.send(content, "setAutoresizingMask:", [FLEXIBLE_SIZE]);
      await host.send(content, "setClipsToBounds:", [1]);
      await this.#painters.set(content, (canvas) => this.#overlays.draw(state, canvas));
      await this.#gestures.attach(content);
      return self;
    };
    host.method(MAP, false, "init", (self) => host.send(self, "initWithFrame:", NO_FRAME));
    host.method(MAP, false, "initWithFrame:", async (self, args) =>
      prepare(Number(await host.inherited("UIView", self, "initWithFrame:", args))),
    );
    host.method(MAP, false, "initWithCoder:", async (self, args) => {
      const view = await prepare(
        Number(await host.inherited("UIView", self, "initWithCoder:", args)),
      );
      const coder = args(Argument.First);
      for (const [name, setter, decode] of NIB_KEYS) {
        const key = host.string(name);
        if (await host.object(coder, "containsValueForKey:", [key]))
          await host.send(view, setter, [await host.object(coder, decode, [key])]);
      }
      return view;
    });
    host.method(MAP, false, "layoutSubviews", async (self, args) => {
      await host.inherited("UIView", self, "layoutSubviews", args);
      const state = maps.get(self);
      const [, , width, height] = await host.bounds(self);
      if (state.content)
        await host.send(state.content, "setFrame:", floatWords(0, 0, width, height));
      const resized = await maps.resized(state);
      if (resized) await this.#control.begin(state, false);
      await this.#control.move(state, state.viewport);
      if (resized) await this.#control.end(state, false);
    });
    host.method(MAP, false, "dealloc", async (self) => {
      const state = maps.get(self);
      state.delegate = 0;
      await this.#control.close(state);
      await this.#callouts.close(state);
      await this.#annotations.close(state);
      await this.#overlays.close(state);
      await this.#users.close(state);
      maps.close(state);
      await host.deallocAs("UIView", self);
    });
  }

  #installProperties(): void {
    const { host } = this,
      maps = this.#maps;
    host.method(MAP, false, "delegate", (self) => maps.get(self).delegate);
    host.method(MAP, false, "setDelegate:", (self, args) => {
      const state = maps.get(self);
      state.delegate = args(Argument.First);
      if (state.delegate) this.changed(state);
    });
    host.method(MAP, false, "mapType", (self) => maps.get(self).mapType);
    host.method(MAP, false, "setMapType:", async (self, args) => {
      const state = maps.get(self);
      state.mapType = args(Argument.First);
      await maps.redraw(state);
    });
    for (const [flag, getter, setter] of FLAGS) {
      host.method(MAP, false, getter, (self) => Number(maps.get(self).flags[flag]));
      host.method(MAP, false, setter, (self, args) => {
        maps.get(self).flags[flag] = Boolean(args(Argument.First));
      });
    }
    host.method(MAP, false, "userLocation", (self) => this.#users.object(maps.get(self)));
    host.method(MAP, false, "isUserLocationVisible", () => 0);
    host.method(MAP, false, "showsUserLocation", (self) => Number(maps.get(self).showsUser));
    host.method(MAP, false, "setShowsUserLocation:", (self, args) =>
      this.#users.show(maps.get(self), Boolean(args(Argument.First))),
    );
    host.method(MAP, false, "userTrackingMode", (self) => maps.get(self).tracking);
    host.method(MAP, false, "setUserTrackingMode:", (self, args) =>
      this.#users.track(maps.get(self), args(Argument.First), false),
    );
    host.method(MAP, false, "setUserTrackingMode:animated:", (self, args) =>
      this.#users.track(maps.get(self), args(Argument.First), Boolean(args(Argument.Second))),
    );
  }
}
