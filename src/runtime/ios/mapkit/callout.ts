import { Argument } from "../objc/host";
import type { InstanceValues } from "../objc/instance-values";
import type { Point } from "../uikit/touch/view-data";
import type { AnnotationViews } from "./annotation-view";
import { HALF, TWICE } from "./constants";
import { floatWords, forgetDestroyed, type MapHost } from "./host";
import type { MapState, Maps } from "./map-state";
import type { Painters } from "./painters";

const CALLOUT = "_MKMapCallout";
const ACCESSORY_SELECTOR = "_mapAccessoryTapped:";
/** UIControlEventTouchUpInside. */
const TOUCH_UP_INSIDE = 64;
const BODY_HEIGHT = 44;
const ARROW_HEIGHT = 10;
const ARROW_HALF_WIDTH = 10;
const CORNER = 8;
const PADDING = 14;
const ACCESSORY_GAP = 8;
const EDGE = 8;
const MINIMUM_WIDTH = 44;
const TITLE_SIZE = 16;
const SUBTITLE_SIZE = 12;
const TITLE_HEIGHT = 20;
const SUBTITLE_HEIGHT = 15;
const BODY_COLOR = "rgba(255,255,255,0.97)";
const LINE_COLOR = "rgba(0,0,0,0.18)";
const GRAY = 0.35;
const RECT_FIELDS = 4;

interface Text {
  readonly value: number;
  readonly size: number;
  readonly height: number;
  readonly gray: number;
}
interface Shown {
  readonly state: MapState;
  readonly view: number;
  readonly controls: readonly number[];
}

function drawBubble(canvas: CanvasRenderingContext2D, width: number, arrow: number): void {
  const bottom = BODY_HEIGHT;
  canvas.beginPath();
  canvas.moveTo(CORNER, 0);
  canvas.arcTo(width, 0, width, bottom, CORNER);
  canvas.arcTo(width, bottom, arrow, bottom, CORNER);
  canvas.lineTo(arrow + ARROW_HALF_WIDTH, bottom);
  canvas.lineTo(arrow, bottom + ARROW_HEIGHT);
  canvas.lineTo(arrow - ARROW_HALF_WIDTH, bottom);
  canvas.arcTo(0, bottom, 0, 0, CORNER);
  canvas.arcTo(0, 0, width, 0, CORNER);
  canvas.closePath();
  canvas.fillStyle = BODY_COLOR;
  canvas.fill();
  canvas.strokeStyle = LINE_COLOR;
  canvas.lineWidth = HALF;
  canvas.stroke();
}

/** The bubble over a selected annotation, with its title, subtitle and accessory views. */
export class Callouts {
  readonly #shown = new Map<number, Shown>();
  readonly #values: InstanceValues;
  constructor(
    private readonly host: MapHost,
    private readonly maps: Maps,
    private readonly views: AnnotationViews,
    private readonly painters: Painters,
  ) {
    this.#values = views.values;
    host.hostClass(CALLOUT, "UIView");
    forgetDestroyed(host, this.#shown);
    host.method(CALLOUT, false, ACCESSORY_SELECTOR, async (self, args) => {
      const shown = this.#shown.get(self);
      if (shown)
        await maps.tell(shown.state, "mapView:annotationView:calloutAccessoryControlTapped:", [
          shown.view,
          args(Argument.First),
        ]);
    });
  }

  async #text(annotation: number, selector: string): Promise<number> {
    const { host } = this;
    const text = host.responds(annotation, selector) ? await host.object(annotation, selector) : 0;
    return text && host.text(text) ? text : 0;
  }
  /** Shows the callout of a selected view, when the view allows one and has a title for it. */
  async open(state: MapState, view: number): Promise<void> {
    await this.close(state);
    const { host } = this,
      annotation = this.#values.get(view, "annotation");
    if (!annotation || !(await host.object(view, "canShowCallout"))) return;
    const title = await this.#text(annotation, "title");
    if (!title) return;
    const subtitle = await this.#text(annotation, "subtitle");
    const callout = await host.make(CALLOUT);
    const texts: Text[] = [{ value: title, size: TITLE_SIZE, height: TITLE_HEIGHT, gray: 0 }];
    if (subtitle)
      texts.push({ value: subtitle, size: SUBTITLE_SIZE, height: SUBTITLE_HEIGHT, gray: GRAY });
    const controls = await this.#fill(state, callout, view, texts);
    await this.close(state);
    this.#shown.set(callout, { state, view, controls });
    state.callout = callout;
    // The app may have deselected or removed the annotation while it gave the texts.
    if (state.entryOfView(view)?.annotation !== state.selected) {
      await this.close(state);
      await host.release(callout);
      return;
    }
    await host.send(await this.maps.content(state), "addSubview:", [callout]);
    await host.release(callout);
    await this.place(state);
  }
  /** Puts the texts and accessory views in the bubble; returns the accessories that are controls. */
  async #fill(
    state: MapState,
    callout: number,
    view: number,
    texts: readonly Text[],
  ): Promise<number[]> {
    const { host } = this;
    const [left, right] = [
      await host.object(view, "leftCalloutAccessoryView"),
      await host.object(view, "rightCalloutAccessoryView"),
    ];
    const accessoryWidth = async (accessory: number): Promise<number> => {
      if (!accessory) return 0;
      const [, , width] = await host.bounds(accessory);
      return width + ACCESSORY_GAP;
    };
    const [leading, trailing] = [await accessoryWidth(left), await accessoryWidth(right)];
    const labels = [];
    for (const text of texts) labels.push(await this.#label(text));
    const room = state.viewport.width - EDGE * TWICE - PADDING * TWICE - leading - trailing;
    const textWidth = Math.max(0, Math.min(room, Math.max(...labels.map(({ width }) => width))));
    const width = Math.max(MINIMUM_WIDTH, textWidth + leading + trailing + PADDING * TWICE);
    await host.send(callout, "setFrame:", floatWords(0, 0, width, BODY_HEIGHT + ARROW_HEIGHT));
    let y = (BODY_HEIGHT - texts.reduce((sum, { height }) => sum + height, 0)) * HALF;
    for (const { label, height } of labels) {
      await host.send(label, "setFrame:", floatWords(PADDING + leading, y, textWidth, height));
      await host.send(callout, "addSubview:", [label]);
      await host.release(label);
      y += height;
    }
    const controls = [];
    for (const [accessory, isLeft] of [
      [left, true],
      [right, false],
    ] as const) {
      if (!accessory) continue;
      const [, , wide, high] = await host.bounds(accessory);
      const x = isLeft ? PADDING * HALF : width - PADDING * HALF - wide;
      await host.send(
        accessory,
        "setFrame:",
        floatWords(x, (BODY_HEIGHT - high) * HALF, wide, high),
      );
      await host.send(callout, "addSubview:", [accessory]);
      if (!host.isKind(accessory, "UIControl")) continue;
      controls.push(accessory);
      await host.send(accessory, "addTarget:action:forControlEvents:", [
        callout,
        host.selector(ACCESSORY_SELECTOR),
        TOUCH_UP_INSIDE,
      ]);
    }
    return controls;
  }
  async #label({
    value,
    size,
    height,
    gray,
  }: Text): Promise<{ readonly label: number; readonly width: number; readonly height: number }> {
    const { host } = this;
    const label = await host.make("UILabel");
    await host.send(label, "setText:", [value]);
    await host.send(label, "setFont:", [
      await host.create("UIFont", "systemFontOfSize:", floatWords(size)),
    ]);
    await host.send(label, "setTextColor:", [host.color([gray, gray, gray, 1])]);
    await host.send(label, "setBackgroundColor:", [host.color([0, 0, 0, 0])]);
    await host.send(label, "sizeToFit");
    const [, , width] = await host.bounds(label);
    return { label, width: Math.ceil(width), height };
  }

  /** Keeps the arrow at the top of the annotation view, and the bubble inside the map if it can. */
  async place(state: MapState): Promise<void> {
    const { host } = this,
      { callout, viewport } = state,
      shown = this.#shown.get(callout);
    if (!shown) return;
    const [x = 0, y = 0, width = 0] = await host.floats(shown.view, "frame", [], RECT_FIELDS);
    const [dx, dy] = this.views.offset(shown.view, "calloutOffset");
    const [, , wide] = await host.bounds(callout);
    const tip: Point = [x + width * HALF + dx, y + dy];
    const reach = CORNER + ARROW_HALF_WIDTH;
    const centered = tip[0] - wide * HALF;
    const inside = Math.min(viewport.width - EDGE - wide, Math.max(EDGE, centered));
    const left = Math.min(tip[0] - reach, Math.max(tip[0] + reach - wide, inside));
    await this.painters.set(callout, async (canvas) => drawBubble(canvas, wide, tip[0] - left));
    await host.send(
      callout,
      "setFrame:",
      floatWords(left, tip[1] - BODY_HEIGHT - ARROW_HEIGHT, wide, BODY_HEIGHT + ARROW_HEIGHT),
    );
  }
  async close(state: MapState): Promise<void> {
    const { host } = this,
      { callout } = state,
      shown = this.#shown.get(callout);
    state.callout = 0;
    if (!shown) return;
    this.#shown.delete(callout);
    for (const control of shown.controls)
      await host.send(control, "removeTarget:action:forControlEvents:", [
        callout,
        host.selector(ACCESSORY_SELECTOR),
        TOUCH_UP_INSIDE,
      ]);
    await host.send(callout, "removeFromSuperview");
  }
  /** Fills the open callout of a view again after its texts or accessories changed. */
  async refresh(state: MapState, view: number): Promise<void> {
    if (this.#shown.get(state.callout)?.view === view) await this.open(state, view);
  }
}
