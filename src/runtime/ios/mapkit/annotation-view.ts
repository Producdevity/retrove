import { Argument } from "../objc/host";
import { installInstanceValues, type InstanceValues } from "../objc/instance-values";
import { floatsMethod, pointArgument } from "../spritekit/host";
import type { Point } from "../uikit/touch/view-data";
import { DragState, MapClass } from "./constants";
import { floatWords, forgetDestroyed, type MapHost } from "./host";
import { drawPin, PIN_CALLOUT_OFFSET, PIN_CENTER_OFFSET, PIN_SIZE } from "./pin-drawing";
import type { Painters } from "./painters";

const { AnnotationView: VIEW, PinView: PIN } = MapClass;
const NO_FRAME = [0, 0, 0, 0];
type OffsetName = "centerOffset" | "calloutOffset";
type Offsets = Record<OffsetName, Point>;

/** What annotation views need from the map they are on. */
export interface AnnotationViewOwner {
  /** Places the view again after its size, image or offset changed. */
  place(view: number): Promise<void>;
  /** The view shows something else in its callout. */
  calloutChanged(view: number): Promise<void>;
  /** The view went from one state of a drag to another. */
  dragged(view: number, state: number, previous: number): Promise<void>;
}
export interface AnnotationViews {
  readonly values: InstanceValues;
  offset(view: number, name: OffsetName): Point;
}

export function installAnnotationViews(
  host: MapHost,
  painters: Painters,
  owner: AnnotationViewOwner,
): AnnotationViews {
  host.hostClass(VIEW, "UIView");
  const values = installInstanceValues(
    host,
    VIEW,
    {
      objects: ["annotation"],
      words: { canShowCallout: 0 },
      flags: { enabled: 1, highlighted: 0, selected: 0, draggable: 0 },
    },
    (self) => host.deallocAs("UIView", self),
  );
  const offsets = new Map<number, Offsets>();
  forgetDestroyed(host, offsets);
  const offsetsOf = (view: number): Offsets => {
    let found = offsets.get(view);
    if (!found) {
      found = { centerOffset: [0, 0], calloutOffset: [0, 0] };
      offsets.set(view, found);
    }
    return found;
  };
  installOffsets(host, offsetsOf, owner);
  installCreation(host, values);
  installImage(host, values, owner);
  installAccessories(host, values, owner);
  host.method(VIEW, false, "setSelected:animated:", (self, args) =>
    values.set(self, "selected", args(Argument.First)),
  );
  installDragState(host, values, owner);
  installPins(host, values, painters, offsetsOf);
  return { values, offset: (view, name) => offsetsOf(view)[name] };
}

function installOffsets(
  host: MapHost,
  offsetsOf: (view: number) => Offsets,
  owner: AnnotationViewOwner,
): void {
  for (const [name, setter] of [
    ["centerOffset", "setCenterOffset:"],
    ["calloutOffset", "setCalloutOffset:"],
  ] as const) {
    floatsMethod(host, VIEW, false, name, (self) => offsetsOf(self)[name]);
    host.method(VIEW, false, setter, (self, args) => {
      offsetsOf(self)[name] = pointArgument(args);
      return owner.place(self);
    });
  }
}

function installCreation(host: MapHost, values: InstanceValues): void {
  host.method(VIEW, false, "initWithAnnotation:reuseIdentifier:", async (self, args) => {
    const annotation = args(Argument.First),
      identifier = args(Argument.Second);
    const view = await host.object(self, "initWithFrame:", NO_FRAME);
    if (!view) return 0;
    await values.hold(view, "annotation", annotation);
    if (identifier) {
      const copy = await host.object(identifier, "copy");
      await values.hold(view, "reuseIdentifier", copy);
      await host.release(copy);
    }
    return view;
  });
  host.method(VIEW, false, "reuseIdentifier", (self) => values.get(self, "reuseIdentifier"));
  host.method(VIEW, false, "prepareForReuse", () => undefined);
}

/** The image is in a view of its own, and the annotation view takes its size. */
function installImage(host: MapHost, values: InstanceValues, owner: AnnotationViewOwner): void {
  host.method(VIEW, false, "image", (self) => values.get(self, "image"));
  host.method(VIEW, false, "setImage:", async (self, args) => {
    const image = args(Argument.First);
    let shown = values.get(self, "imageView");
    await values.hold(self, "image", image);
    if (!shown && !image) return;
    if (!shown) {
      shown = await host.make("UIImageView");
      await values.hold(self, "imageView", shown);
      await host.send(self, "insertSubview:atIndex:", [shown, 0]);
      await host.release(shown);
    }
    await host.send(shown, "setImage:", [image]);
    const size = image ? await host.point(image, "size") : [0, 0];
    const frame = floatWords(0, 0, ...size);
    await host.send(shown, "setFrame:", frame);
    await host.send(self, "setBounds:", frame);
    await owner.place(self);
  });
}

function installAccessories(
  host: MapHost,
  values: InstanceValues,
  owner: AnnotationViewOwner,
): void {
  for (const [name, setter] of [
    ["leftCalloutAccessoryView", "setLeftCalloutAccessoryView:"],
    ["rightCalloutAccessoryView", "setRightCalloutAccessoryView:"],
  ] as const) {
    host.method(VIEW, false, name, (self) => values.get(self, name));
    host.method(VIEW, false, setter, async (self, args) => {
      await values.hold(self, name, args(Argument.First));
      await owner.calloutChanged(self);
    });
  }
}

/** A plain view keeps the state it is given; a pin also finishes the lift and the drop. */
function installDragState(host: MapHost, values: InstanceValues, owner: AnnotationViewOwner): void {
  const change = async (self: number, state: number): Promise<void> => {
    const previous = values.get(self, "dragState");
    if (previous === state) return;
    values.set(self, "dragState", state);
    await owner.dragged(self, state, previous);
  };
  host.method(VIEW, false, "dragState", (self) => values.get(self, "dragState"));
  for (const selector of ["setDragState:", "setDragState:animated:"])
    host.method(VIEW, false, selector, (self, args) => change(self, args(Argument.First)));
  host.hostClass(PIN, VIEW);
  const finished = new Map<number, number>([
    [DragState.Starting, DragState.Dragging],
    [DragState.Ending, DragState.None],
    [DragState.Canceling, DragState.None],
  ]);
  host.method(PIN, false, "setDragState:animated:", async (self, args) => {
    const state = args(Argument.First),
      next = finished.get(state);
    await change(self, state);
    if (next !== undefined) await change(self, next);
  });
}

function installPins(
  host: MapHost,
  values: InstanceValues,
  painters: Painters,
  offsetsOf: (view: number) => Offsets,
): void {
  host.method(PIN, false, "initWithAnnotation:reuseIdentifier:", async (self, args) => {
    const view = Number(
      await host.inherited(VIEW, self, "initWithAnnotation:reuseIdentifier:", args),
    );
    if (!view) return 0;
    await host.send(view, "setBounds:", floatWords(0, 0, PIN_SIZE.width, PIN_SIZE.height));
    Object.assign(offsetsOf(view), {
      centerOffset: [PIN_CENTER_OFFSET.x, PIN_CENTER_OFFSET.y],
      calloutOffset: [PIN_CALLOUT_OFFSET.x, PIN_CALLOUT_OFFSET.y],
    });
    // A pin with an image of the app's shows that image in place of the pin.
    await painters.set(view, async (canvas) => {
      if (!values.get(view, "image")) drawPin(canvas, values.get(view, "pinColor"));
    });
    return view;
  });
  host.method(PIN, false, "pinColor", (self) => values.get(self, "pinColor"));
  host.method(PIN, false, "setPinColor:", async (self, args) => {
    values.set(self, "pinColor", args(Argument.First));
    await host.send(self, "setNeedsDisplay");
  });
  host.method(PIN, false, "animatesDrop", (self) => values.get(self, "animatesDrop"));
  host.method(PIN, false, "setAnimatesDrop:", (self, args) =>
    values.set(self, "animatesDrop", args(Argument.First)),
  );
}
