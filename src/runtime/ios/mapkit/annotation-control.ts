import type { AnnotationViews } from "./annotation-view";
import type { Callouts } from "./callout";
import { DragState, MapClass } from "./constants";
import { floatWords, type MapHost } from "./host";
import type { Maps, MapState, PlacedAnnotation } from "./map-state";
import { coordinate, mapPoint, type MapPoint } from "./projection";
import { argumentWords, coordinateDoubles, coordinateFrom } from "./values";

const OBSERVER = "_MKMapCoordinateObserver";
const COORDINATE = "coordinate";
const COORDINATE_DOUBLES = 2;
/** The reuse identifier of the pins the map makes itself. */
const STANDARD_PIN = "_MKStandardPin";
/** Annotations this far outside the map keep their view, in screen points. */
const MARGIN = 200;
const DROP_SECONDS = 0.4;
/** Each pin that drops starts a moment after the one before it. */
const DROP_INTERVAL_SECONDS = 0.04;
/** UIViewAnimationOptionCurveEaseIn. */
const EASE_IN = 0x1_0000;

/** The annotations of maps and the views that stand for the ones in sight. */
export class AnnotationControl {
  readonly #observers = new Map<number, MapState>();
  constructor(
    private readonly host: MapHost,
    private readonly maps: Maps,
    private readonly views: AnnotationViews,
    private readonly callouts: Callouts,
    /** Has the map make and drop views when it next has time. */
    private readonly changed: (state: MapState) => void,
  ) {
    host.hostClass(OBSERVER, "NSObject");
    host.method(
      OBSERVER,
      false,
      "observeValueForKeyPath:ofObject:change:context:",
      async (self, args) => {
        const state = this.#observers.get(self),
          entry = state?.entry(args(1));
        if (state && entry) await this.#follow(state, entry);
      },
    );
  }

  async #point(annotation: number): Promise<MapPoint> {
    return mapPoint(
      coordinateFrom(await this.host.doubles(annotation, COORDINATE, [], COORDINATE_DOUBLES)),
    );
  }
  async #follow(state: MapState, entry: PlacedAnnotation): Promise<void> {
    entry.point = await this.#point(entry.annotation);
    if (entry.view) await this.#position(state, entry);
    else this.changed(state);
  }
  async #observe(state: MapState, annotation: number, on: boolean): Promise<void> {
    const { host } = this;
    if (!host.responds(annotation, "addObserver:forKeyPath:options:context:")) return;
    if (!state.observer) {
      state.observer = await host.make(OBSERVER);
      this.#observers.set(state.observer, state);
    }
    if (on)
      await host.send(annotation, "addObserver:forKeyPath:options:context:", [
        state.observer,
        host.string(COORDINATE),
        0,
        0,
      ]);
    else
      await host.send(annotation, "removeObserver:forKeyPath:", [
        state.observer,
        host.string(COORDINATE),
      ]);
  }

  async add(state: MapState, annotation: number): Promise<void> {
    const { host } = this;
    if (!annotation) host.invalid("An annotation cannot be nil");
    if (!host.responds(annotation, COORDINATE))
      host.invalid("An annotation must have a coordinate");
    if (state.entry(annotation)) return;
    const point = await this.#point(annotation);
    if (state.entry(annotation)) return;
    state.annotations.push({ annotation: host.retain(annotation), point, view: 0 });
    await this.#observe(state, annotation, true);
    this.changed(state);
  }
  async remove(state: MapState, annotation: number): Promise<void> {
    const entry = state.entry(annotation);
    if (!entry) return;
    if (state.selected === annotation) await this.deselect(state);
    // The delegate, or another thread while it waits, may have removed it.
    if (!state.annotations.includes(entry)) return;
    state.annotations = state.annotations.filter((each) => each !== entry);
    await this.#recycle(state, entry);
    await this.#observe(state, annotation, false);
    await this.host.release(annotation);
  }
  async close(state: MapState): Promise<void> {
    const { host } = this;
    state.selected = 0;
    for (const { annotation } of state.annotations.splice(0)) {
      await this.#observe(state, annotation, false);
      await host.release(annotation);
    }
    for (const views of state.spare.values())
      for (const view of views.splice(0)) await host.release(view);
    if (state.observer) {
      this.#observers.delete(state.observer);
      await host.release(state.observer);
    }
  }

  #inSight({ viewport }: MapState, { point }: PlacedAnnotation): boolean {
    const [x, y] = viewport.toView(point);
    return (
      x >= -MARGIN && y >= -MARGIN && x <= viewport.width + MARGIN && y <= viewport.height + MARGIN
    );
  }
  /** Makes views for the annotations that came into sight and drops those of the others. */
  async update(state: MapState): Promise<void> {
    const added: PlacedAnnotation[] = [];
    for (const entry of [...state.annotations]) {
      const inSight = this.#inSight(state, entry);
      if (!inSight && entry.view && entry.annotation !== state.selected)
        await this.#recycle(state, entry);
      if (!inSight || entry.view || !state.annotations.includes(entry)) continue;
      if (await this.#makeView(state, entry)) added.push(entry);
    }
    // The delegate can remove an annotation while it makes the view of the next.
    const shown = added.filter(({ view }) => view);
    if (!shown.length) return;
    await this.maps.tell(state, "mapView:didAddAnnotationViews:", [
      this.host.array(shown.map(({ view }) => view)),
    ]);
    await this.#drop(shown);
    const selected = shown.find(({ annotation }) => annotation === state.selected);
    if (selected) await this.#showSelection(state, selected);
  }
  async #makeView(state: MapState, entry: PlacedAnnotation): Promise<boolean> {
    const { host } = this,
      { annotation } = entry;
    let view = await this.maps.tell(state, "mapView:viewForAnnotation:", [annotation]);
    if (!view && state.annotations.includes(entry))
      view = await this.#standardPin(state, annotation);
    if (!state.annotations.includes(entry) || entry.view) return false;
    const content = await this.maps.content(state);
    const below = state.annotations.filter(
      (each) => each.view && each.point.y <= entry.point.y,
    ).length;
    entry.view = view;
    await this.#position(state, entry);
    await host.send(content, "insertSubview:atIndex:", [view, below]);
    return true;
  }
  /** The red pin of an annotation that the app has no view for. */
  async #standardPin(state: MapState, annotation: number): Promise<number> {
    const { host } = this;
    const spare = await this.dequeue(state, STANDARD_PIN);
    if (spare) {
      await host.send(spare, "setAnnotation:", [annotation]);
      return spare;
    }
    const pin = await host.make(MapClass.PinView, "initWithAnnotation:reuseIdentifier:", [
      annotation,
      host.string(STANDARD_PIN),
    ]);
    await host.send(pin, "setCanShowCallout:", [1]);
    return host.autorelease(pin);
  }
  /** Takes the view off the map; one with a reuse identifier waits for the app to ask for it. */
  async #recycle(state: MapState, entry: PlacedAnnotation): Promise<void> {
    const { host } = this,
      { view } = entry;
    entry.view = 0;
    if (!view) return;
    const identifier = await host.object(view, "reuseIdentifier");
    if (identifier) {
      const key = host.text(identifier),
        waiting = state.spare.get(key) ?? [];
      waiting.push(host.retain(view));
      state.spare.set(key, waiting);
    }
    await host.send(view, "removeFromSuperview");
  }
  async dequeue(state: MapState, identifier: string): Promise<number> {
    const view = state.spare.get(identifier)?.pop();
    if (!view) return 0;
    await this.host.send(view, "prepareForReuse");
    return this.host.autorelease(view);
  }
  /** Lets new pins that ask for it fall from above the map. */
  async #drop(added: readonly PlacedAnnotation[]): Promise<void> {
    const { host } = this;
    let delay = 0;
    for (const { view } of added) {
      if (!view || !host.isKind(view, MapClass.PinView)) continue;
      if (!(await host.object(view, "animatesDrop"))) continue;
      const [x, y] = await host.point(view, "center");
      await host.send(view, "setCenter:", floatWords(x, -MARGIN));
      await host.core.late
        .input()
        .withAnimation(DROP_SECONDS, delay, EASE_IN, async () =>
          host.send(view, "setCenter:", floatWords(x, y)),
        );
      delay += DROP_INTERVAL_SECONDS;
    }
  }

  async #position(state: MapState, { view, point }: PlacedAnnotation): Promise<void> {
    const [x, y] = state.viewport.toView(point),
      [dx, dy] = this.views.offset(view, "centerOffset");
    await this.host.send(view, "setCenter:", floatWords(x + dx, y + dy));
    if (state.selected && state.entryOfView(view)?.annotation === state.selected)
      await this.callouts.place(state);
  }
  /** Moves every view to where the map now has its annotation. */
  async reposition(state: MapState): Promise<void> {
    for (const entry of [...state.annotations])
      if (entry.view && !this.#dragging(entry.view)) await this.#position(state, entry);
  }
  #dragging(view: number): boolean {
    const state = this.views.values.get(view, "dragState");
    return state === DragState.Starting || state === DragState.Dragging;
  }
  async place(state: MapState, view: number): Promise<void> {
    const entry = state.entryOfView(view);
    if (entry) await this.#position(state, entry);
  }
  /** What a tap or a drag at a point of the content is on. */
  async hitAt(
    state: MapState,
    x: number,
    y: number,
  ): Promise<{ readonly entry?: PlacedAnnotation; readonly callout: boolean }> {
    const { host } = this;
    let view = await host.object(state.content, "hitTest:withEvent:", [...floatWords(x, y), 0]);
    while (view && view !== state.content) {
      const entry = state.entryOfView(view);
      if (entry) return { entry, callout: false };
      if (view === state.callout) return { callout: true };
      view = await host.object(view, "superview");
    }
    return { callout: false };
  }

  async select(state: MapState, annotation: number): Promise<void> {
    const entry = state.entry(annotation);
    if (!entry || state.selected === annotation) return;
    await this.deselect(state);
    if (!state.annotations.includes(entry)) return;
    state.selected = annotation;
    if (entry.view) await this.#showSelection(state, entry);
  }
  async #showSelection(state: MapState, { view, annotation }: PlacedAnnotation): Promise<void> {
    const { host } = this;
    await host.send(state.content, "bringSubviewToFront:", [view]);
    await host.send(view, "setSelected:animated:", [1, 1]);
    await this.callouts.open(state, view);
    if (state.selected === annotation)
      await this.maps.tell(state, "mapView:didSelectAnnotationView:", [view]);
  }
  async deselect(state: MapState): Promise<void> {
    const view = state.entry(state.selected)?.view;
    state.selected = 0;
    await this.callouts.close(state);
    if (!view) return;
    await this.host.send(view, "setSelected:animated:", [0, 1]);
    await this.maps.tell(state, "mapView:didDeselectAnnotationView:", [view]);
  }

  /** Moves the annotation of a dragged view to where the view was let go. */
  async drop(state: MapState, entry: PlacedAnnotation): Promise<void> {
    const { host } = this,
      { annotation, view } = entry;
    const [x, y] = await host.point(view, "center"),
      [dx, dy] = this.views.offset(view, "centerOffset");
    if (host.responds(annotation, "setCoordinate:"))
      await host.send(
        annotation,
        "setCoordinate:",
        argumentWords(coordinateDoubles(coordinate(state.viewport.toMap([x - dx, y - dy])))),
      );
    await this.#follow(state, entry);
  }
}
