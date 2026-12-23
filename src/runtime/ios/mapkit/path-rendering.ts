import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import type { Segment } from "../../graphics/core-graphics/paths";
import { Argument, type GuestArguments } from "../objc/host";
import { HALF, MapClass } from "./constants";
import { floatWords, type MapHost } from "./host";
import type { Renderings } from "./overlay-rendering";
import { roadWidth, type MapPoint } from "./projection";
import type { Shapes } from "./shapes";

const PATH_RENDERER = "MKOverlayPathRenderer";
const PATH_VIEW = "MKOverlayPathView";
/** kCGLineCapRound and kCGLineJoinRound. */
const ROUND = 1;
const MITER_LIMIT_RATIO = 10;
const MITER_LIMIT = floatBits(MITER_LIMIT_RATIO);
/** drawMapRect:zoomScale:inContext: after the rectangle. */
const DrawArgument = { Scale: 8, Context: 9 } as const;
/** How far along a quarter of a circle the control points of its Bézier curve lie. */
const CIRCLE_CONTROL = 0.552_284_75;

interface PathState {
  /** A retained CGPath, or nil until something draws it. */
  path: number;
  /** Retained UIColors and an NSArray of NSNumber. */
  fillColor: number;
  strokeColor: number;
  lineDashPattern: number;
  /** Floats, by their bits, and enumerations. */
  readonly words: Record<string, number>;
}
type HeldName = "fillColor" | "strokeColor" | "lineDashPattern";
const setterFor = (name: string) => `set${name.slice(0, 1).toUpperCase()}${name.slice(1)}:`;

/** The overlay renderers that fill and stroke a path, in both families. */
export function installPathRenderers(host: MapHost, renderings: Renderings, shapes: Shapes): void {
  const states = new Map<number, PathState>();
  const get = (self: number): PathState => {
    let state = states.get(self);
    if (!state) {
      state = {
        path: 0,
        fillColor: 0,
        strokeColor: 0,
        lineDashPattern: 0,
        words: {
          lineWidth: 0,
          lineJoin: ROUND,
          lineCap: ROUND,
          miterLimit: MITER_LIMIT,
          lineDashPhase: 0,
        },
      };
      states.set(self, state);
    }
    return state;
  };
  for (const [name, parent] of [
    [PATH_RENDERER, MapClass.Renderer],
    [PATH_VIEW, MapClass.OverlayView],
  ] as const) {
    host.hostClass(name, parent);
    installProperties(host, name, get, renderings);
    installPath(host, name, get, renderings);
    installDrawing(host, name, get);
    host.method(name, false, "dealloc", async (self) => {
      const state = states.get(self);
      states.delete(self);
      if (state) {
        for (const held of [state.fillColor, state.strokeColor, state.lineDashPattern])
          if (held) await host.release(held);
        if (state.path) await host.graphics()?.release(state.path);
      }
      await host.deallocAs(parent, self);
    });
  }
  installShapeRenderers(host, renderings, shapes);
}

function installProperties(
  host: MapHost,
  className: string,
  get: (self: number) => PathState,
  renderings: Renderings,
): void {
  const held: readonly HeldName[] = ["fillColor", "strokeColor", "lineDashPattern"];
  for (const name of held) {
    host.method(className, false, name, (self) => get(self)[name]);
    host.method(className, false, setterFor(name), async (self, args) => {
      const state = get(self),
        previous = state[name],
        value = args(Argument.First);
      state[name] = value ? host.retain(value) : 0;
      if (previous) await host.release(previous);
      await renderings.redraw(self);
    });
  }
  for (const name of ["lineWidth", "lineJoin", "lineCap", "miterLimit", "lineDashPhase"]) {
    host.method(className, false, name, (self) => get(self).words[name] ?? 0);
    host.method(className, false, setterFor(name), (self, args) => {
      get(self).words[name] = args(Argument.First);
      return renderings.redraw(self);
    });
  }
}

function installPath(
  host: MapHost,
  className: string,
  get: (self: number) => PathState,
  renderings: Renderings,
): void {
  const replace = async (self: number, path: number): Promise<void> => {
    const state = get(self),
      graphics = host.graphics(),
      previous = state.path;
    state.path = path && graphics ? graphics.retain(path) : 0;
    if (previous) await graphics?.release(previous);
  };
  host.method(className, false, "createPath", () => undefined);
  host.method(className, false, "path", async (self) => {
    if (!get(self).path) await host.send(self, "createPath");
    return get(self).path;
  });
  host.method(className, false, "setPath:", (self, args) => replace(self, args(Argument.First)));
  host.method(className, false, "invalidatePath", async (self) => {
    await replace(self, 0);
    await renderings.redraw(self);
  });
}

function installDrawing(host: MapHost, className: string, get: (self: number) => PathState): void {
  const call = (name: string, ...args: number[]): unknown =>
    host.graphics()?.funcs[name]?.((index) => args[index] ?? 0);
  host.method(className, false, "drawMapRect:zoomScale:inContext:", async (self, args) => {
    const scale = args(DrawArgument.Scale),
      context = args(DrawArgument.Context),
      path = await host.object(self, "path");
    if (!path) return;
    if (await host.object(self, "fillColor")) {
      await host.send(self, "applyFillPropertiesToContext:atZoomScale:", [context, scale]);
      await host.send(self, "fillPath:inContext:", [path, context]);
    }
    if (await host.object(self, "strokeColor")) {
      await host.send(self, "applyStrokePropertiesToContext:atZoomScale:", [context, scale]);
      await host.send(self, "strokePath:inContext:", [path, context]);
    }
  });
  host.method(className, false, "applyFillPropertiesToContext:atZoomScale:", async (self, args) => {
    const { fillColor } = get(self);
    if (fillColor)
      await call(
        "_CGContextSetFillColorWithColor",
        args(Argument.First),
        await host.object(fillColor, "CGColor"),
      );
  });
  host.method(
    className,
    false,
    "applyStrokePropertiesToContext:atZoomScale:",
    async (self, args) => {
      const context = args(Argument.First),
        scale = floatFromBits(args(Argument.Second)),
        { strokeColor, words, lineDashPattern } = get(self);
      const width = floatFromBits(words.lineWidth ?? 0);
      if (strokeColor)
        await call(
          "_CGContextSetStrokeColorWithColor",
          context,
          await host.object(strokeColor, "CGColor"),
        );
      await call(
        "_CGContextSetLineWidth",
        context,
        floatBits(width > 0 ? width / scale : roadWidth(scale)),
      );
      await call("_CGContextSetLineCap", context, words.lineCap ?? ROUND);
      await call("_CGContextSetLineJoin", context, words.lineJoin ?? ROUND);
      await call("_CGContextSetMiterLimit", context, words.miterLimit ?? MITER_LIMIT);
      const phase = floatFromBits(words.lineDashPhase ?? 0) / scale;
      await dash(host, lineDashPattern, scale, (lengths, count) =>
        call("_CGContextSetLineDash", context, floatBits(phase), lengths, count),
      );
    },
  );
  for (const [selector, draw] of [
    ["fillPath:inContext:", "_CGContextEOFillPath"],
    ["strokePath:inContext:", "_CGContextStrokePath"],
  ] as const)
    host.method(className, false, selector, async (_self, args: GuestArguments) => {
      const context = args(Argument.Second);
      await call("_CGContextBeginPath", context);
      await call("_CGContextAddPath", context, args(Argument.First));
      await call(draw, context);
    });
}

/** Hands over the lengths of a dash pattern, which is in screen points, in map points. */
async function dash(
  host: MapHost,
  pattern: number,
  scale: number,
  apply: (lengths: number, count: number) => unknown,
): Promise<void> {
  const lengths: number[] = [];
  for (const number of host.items(pattern))
    lengths.push(floatFromBits(await host.object(number, "floatValue")) / scale);
  if (!lengths.length) {
    await apply(0, 0);
    return;
  }
  const { memory, guest } = host.core;
  const address = memory.zero(lengths.length * WORD_BYTES);
  try {
    floatWords(...lengths).forEach((word, index) => host.write(address + index * WORD_BYTES, word));
    await apply(address, lengths.length);
  } finally {
    guest.heap.free(address);
  }
}

type Outline = (overlay: number, origin: MapPoint) => readonly Segment[];

function installShapeRenderers(host: MapHost, renderings: Renderings, shapes: Shapes): void {
  const line = (overlay: number, origin: MapPoint, closed: boolean): Segment[] => {
    const segments = shapes.get(overlay).points.map(({ x, y }, index): Segment => ({
      op: index ? "line" : "move",
      to: [x - origin.x, y - origin.y],
    }));
    return closed && segments.length ? [...segments, { op: "close" }] : segments;
  };
  const polygon: Outline = (overlay, origin) => [
    ...line(overlay, origin, true),
    ...host.items(shapes.get(overlay).interior).flatMap((inner) => line(inner, origin, true)),
  ];
  const circle: Outline = (overlay, origin) => {
    const { x, y, width } = shapes.get(overlay).bounds;
    return circleSegments(x - origin.x, y - origin.y, width);
  };
  const outlines: readonly (readonly [string, Outline])[] = [
    ["Circle", circle],
    ["Polygon", polygon],
    ["Polyline", (overlay, origin) => line(overlay, origin, false)],
  ];
  for (const [noun, outline] of outlines)
    for (const [suffix, parent] of [
      ["Renderer", PATH_RENDERER],
      ["View", PATH_VIEW],
    ] as const) {
      const name = `MK${noun}${suffix}`;
      host.hostClass(name, parent);
      host.method(name, false, `initWith${noun}:`, (self, args) =>
        host.send(self, "initWithOverlay:", [args(Argument.First)]),
      );
      host.method(name, false, noun.toLowerCase(), (self) => host.send(self, "overlay"));
      host.method(name, false, "createPath", async (self) => {
        const graphics = host.graphics();
        if (!graphics) return;
        const { overlay, origin } = renderings.get(self);
        const path = graphics.createPath(outline(overlay, origin));
        await host.send(self, "setPath:", [path]);
        await graphics.release(path);
      });
    }
}

/** A circle of four curves inside a square. */
export function circleSegments(x: number, y: number, side: number): Segment[] {
  const radius = side * HALF,
    reach = radius * CIRCLE_CONTROL,
    [cx, cy] = [x + radius, y + radius];
  const quarter = (fromX: number, fromY: number, toX: number, toY: number): Segment => ({
    op: "curve",
    first: [cx + fromX * radius + toX * reach, cy + fromY * radius + toY * reach],
    second: [cx + toX * radius + fromX * reach, cy + toY * radius + fromY * reach],
    to: [cx + toX * radius, cy + toY * radius],
  });
  return [
    { op: "move", to: [cx + radius, cy] },
    quarter(1, 0, 0, 1),
    quarter(0, 1, -1, 0),
    quarter(-1, 0, 0, -1),
    quarter(0, -1, 1, 0),
    { op: "close" },
  ];
}
