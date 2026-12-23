import { floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { Point } from "../uikit/touch/view-data";
import type { AnnotationControl } from "./annotation-control";
import type { AnnotationViews } from "./annotation-view";
import { DragState, HALF, MapClass, Tracking, TWICE } from "./constants";
import { floatWords, forgetDestroyed, type MapHost } from "./host";
import type { MapFlag, Maps, MapState, PlacedAnnotation } from "./map-state";
import { degrees } from "./projection";
import type { RegionControl } from "./region-control";

const { Content: CONTENT } = MapClass;
/** UIGestureRecognizerState. */
const Phase = { Began: 1, Changed: 2, Ended: 3 } as const;

interface Kind {
  readonly className: string;
  readonly selector: string;
  /** The property of the map that switches the gesture off. */
  readonly flag?: MapFlag;
  /** Goes on together with the other gestures that move the map. */
  readonly moves?: boolean;
  readonly setup?: readonly (readonly [string, number])[];
}
const KINDS = {
  pan: {
    className: "UIPanGestureRecognizer",
    selector: "_mapPanned:",
    flag: "scrollEnabled",
    moves: true,
  },
  pinch: {
    className: "UIPinchGestureRecognizer",
    selector: "_mapPinched:",
    flag: "zoomEnabled",
    moves: true,
  },
  rotation: {
    className: "UIRotationGestureRecognizer",
    selector: "_mapRotated:",
    flag: "rotateEnabled",
    moves: true,
  },
  zoomIn: {
    className: "UITapGestureRecognizer",
    selector: "_mapDoubleTapped:",
    flag: "zoomEnabled",
    setup: [["setNumberOfTapsRequired:", TWICE]],
  },
  zoomOut: {
    className: "UITapGestureRecognizer",
    selector: "_mapTwoFingerTapped:",
    flag: "zoomEnabled",
    setup: [["setNumberOfTouchesRequired:", TWICE]],
  },
  tap: { className: "UITapGestureRecognizer", selector: "_mapTapped:" },
  hold: { className: "UILongPressGestureRecognizer", selector: "_mapHeld:" },
} as const satisfies Record<string, Kind>;

interface Drag {
  readonly entry: PlacedAnnotation;
  /** From the finger to the center of the view. */
  readonly offset: Point;
}

/** The touches that move a map, select its annotations and drag them. */
export class MapGestures {
  readonly #kinds = new Map<number, Kind>();
  readonly #drags = new Map<MapState, Drag>();
  constructor(
    private readonly host: MapHost,
    private readonly maps: Maps,
    private readonly control: RegionControl,
    private readonly annotations: AnnotationControl,
    private readonly views: AnnotationViews,
    private readonly trackingChanged: (state: MapState, mode: number) => Promise<void>,
  ) {
    forgetDestroyed(host, this.#kinds);
    this.#handle(KINDS.pan.selector, (state, gesture, phase) => this.#pan(state, gesture, phase));
    this.#handle(KINDS.pinch.selector, (state, gesture, phase) =>
      this.#pinch(state, gesture, phase),
    );
    this.#handle(KINDS.rotation.selector, (state, gesture, phase) =>
      this.#rotate(state, gesture, phase),
    );
    this.#handle(KINDS.zoomIn.selector, (state, gesture) => this.#zoom(state, gesture, TWICE));
    this.#handle(KINDS.zoomOut.selector, (state, gesture) => this.#zoom(state, gesture, HALF));
    this.#handle(KINDS.tap.selector, (state, gesture) => this.#tap(state, gesture));
    this.#handle(KINDS.hold.selector, (state, gesture, phase) => this.#hold(state, gesture, phase));
    this.#installDelegate();
  }
  #handle(
    selector: string,
    action: (state: MapState, gesture: number, phase: number) => Promise<void>,
  ): void {
    this.host.method(CONTENT, false, selector, async (self, args) => {
      const state = this.maps.ofContent(self),
        gesture = args(Argument.First);
      if (state) await action(state, gesture, await this.host.object(gesture, "state"));
    });
  }
  #installDelegate(): void {
    const { host, maps } = this;
    host.method(CONTENT, false, "gestureRecognizer:shouldReceiveTouch:", async (self, args) => {
      const state = maps.ofContent(self),
        kind = this.#kinds.get(args(Argument.First));
      if (!state || !kind) return 1;
      if (kind.flag) return Number(state.flags[kind.flag]);
      if (kind !== KINDS.hold) return 1;
      return Number(await this.#draggable(state, args(Argument.Second)));
    });
    host.method(
      CONTENT,
      false,
      "gestureRecognizer:shouldRecognizeSimultaneouslyWithGestureRecognizer:",
      (_self, args) =>
        Number(
          [Argument.First, Argument.Second].every((index) => this.#kinds.get(args(index))?.moves),
        ),
    );
  }
  async #draggable(state: MapState, touch: number): Promise<boolean> {
    const { host } = this;
    const [x, y] = await host.point(touch, "locationInView:", [state.content]),
      { entry } = await this.annotations.hitAt(state, x, y);
    return (
      entry !== undefined &&
      (await host.object(entry.view, "isDraggable")) !== 0 &&
      host.responds(entry.annotation, "setCoordinate:")
    );
  }
  /** Gives the content of a new map its recognizers. */
  async attach(content: number): Promise<void> {
    const { host } = this;
    await host.send(content, "setMultipleTouchEnabled:", [1]);
    for (const kind of Object.values<Kind>(KINDS)) {
      const gesture = await host.make(kind.className, "initWithTarget:action:", [
        content,
        host.selector(kind.selector),
      ]);
      this.#kinds.set(gesture, kind);
      for (const [setter, value] of kind.setup ?? []) await host.send(gesture, setter, [value]);
      await host.send(gesture, "setDelegate:", [content]);
      await host.send(content, "addGestureRecognizer:", [gesture]);
      await host.release(gesture);
    }
  }

  /** Follows the start and the end of a gesture that moves the map; true while it goes on. */
  async #during(state: MapState, gesture: number, phase: number): Promise<boolean> {
    if (phase === Phase.Began) {
      await this.control.stop(state);
      state.gestures.add(gesture);
      state.wanted = undefined;
      await this.control.begin(state, false);
      if (state.tracking !== Tracking.None) await this.trackingChanged(state, Tracking.None);
    }
    if (phase === Phase.Began || phase === Phase.Changed) return true;
    state.gestures.delete(gesture);
    return false;
  }
  async #pan(state: MapState, gesture: number, phase: number): Promise<void> {
    const { host, control } = this,
      { content } = state;
    if (await this.#during(state, gesture, phase)) {
      const moved = await host.point(gesture, "translationInView:", [content]);
      await host.send(gesture, "setTranslation:inView:", [...floatWords(0, 0), content]);
      await control.move(state, state.viewport.panned(moved));
      return;
    }
    if (state.gestures.size) return;
    if (phase === Phase.Ended)
      await control.slide(state, await host.point(gesture, "velocityInView:", [content]));
    else await control.end(state, false);
  }
  /** The point that stays in place: between the fingers, or the center when it may not scroll. */
  async #anchor({ content, flags, viewport }: MapState, gesture: number): Promise<Point> {
    return flags.scrollEnabled
      ? this.host.point(gesture, "locationInView:", [content])
      : [viewport.width * HALF, viewport.height * HALF];
  }
  async #pinch(state: MapState, gesture: number, phase: number): Promise<void> {
    const { host, control } = this;
    if (await this.#during(state, gesture, phase)) {
      const factor = floatFromBits(await host.object(gesture, "scale"));
      await host.send(gesture, "setScale:", floatWords(1));
      const anchor = await this.#anchor(state, gesture);
      if (factor > 0) await control.move(state, state.viewport.transformed(factor, 0, anchor));
    } else if (!state.gestures.size) await control.end(state, false);
  }
  async #rotate(state: MapState, gesture: number, phase: number): Promise<void> {
    const { host, control } = this;
    if (await this.#during(state, gesture, phase)) {
      const turn = degrees(floatFromBits(await host.object(gesture, "rotation")));
      await host.send(gesture, "setRotation:", floatWords(0));
      const anchor = await this.#anchor(state, gesture);
      await control.move(state, state.viewport.transformed(1, -turn, anchor));
    } else if (!state.gestures.size) await control.end(state, false);
  }
  async #zoom(state: MapState, gesture: number, factor: number): Promise<void> {
    const anchor = await this.#anchor(state, gesture);
    await this.control.set(state, state.viewport.transformed(factor, 0, anchor), true);
  }
  async #tap(state: MapState, gesture: number): Promise<void> {
    const { host, annotations } = this;
    const [x, y] = await host.point(gesture, "locationInView:", [state.content]),
      { entry, callout } = await annotations.hitAt(state, x, y);
    if (callout) return;
    if (!entry) await annotations.deselect(state);
    else if (await host.object(entry.view, "isEnabled"))
      await annotations.select(state, entry.annotation);
  }

  async #hold(state: MapState, gesture: number, phase: number): Promise<void> {
    const { host, annotations } = this;
    const [x, y] = await host.point(gesture, "locationInView:", [state.content]);
    if (phase === Phase.Began) {
      const { entry } = await annotations.hitAt(state, x, y);
      if (!entry) return;
      const [centerX, centerY] = await host.point(entry.view, "center");
      this.#drags.set(state, { entry, offset: [centerX - x, centerY - y] });
      await this.#setDragState(entry, DragState.Starting);
      return;
    }
    const drag = this.#drags.get(state);
    if (!drag?.entry.view) return;
    const { entry, offset } = drag;
    if (phase === Phase.Changed) {
      // The app's own views say when they are lifted and follow the finger.
      if (this.views.values.get(entry.view, "dragState") !== DragState.Dragging) return;
      await host.send(entry.view, "setCenter:", floatWords(x + offset[0], y + offset[1]));
      return;
    }
    this.#drags.delete(state);
    const dropped = phase === Phase.Ended;
    if (dropped) await annotations.drop(state, entry);
    await this.#setDragState(entry, dropped ? DragState.Ending : DragState.Canceling);
    await annotations.place(state, entry.view);
  }
  async #setDragState({ view }: PlacedAnnotation, next: number): Promise<void> {
    await this.host.send(view, "setDragState:animated:", [next, 1]);
  }
}
