import { HALF } from "./constants";
import type { Point } from "../uikit/touch/view-data";
import {
  FULL_TURN,
  metersPerMapPoint,
  coordinate,
  radians,
  WORLD,
  wrappedX,
  type MapPoint,
  type MapRect,
} from "./projection";

/** One screen point shows at least one map point. */
const MAXIMUM_SCALE = 1;
/** The camera sees the height of the map in an angle of 30 degrees. */
const HALF_VIEW_ANGLE_DEGREES = 15;
const HALF_VIEW_ANGLE = radians(HALF_VIEW_ANGLE_DEGREES);

/** Padding in screen points, in UIEdgeInsets order. */
export type Insets = readonly [top: number, left: number, bottom: number, right: number];
const NO_INSETS: Insets = [0, 0, 0, 0];

const normalized = (heading: number): number =>
  heading - Math.floor(heading / FULL_TURN) * FULL_TURN;
/** `value` moved by whole periods to lie nearest to `target`. */
const nearest = (value: number, target: number, period: number): number =>
  value - Math.round((value - target) / period) * period;

/** The part of the world a map of some size shows. */
export class Viewport {
  readonly center: MapPoint;
  /** Screen points for each map point: an MKZoomScale. */
  readonly scale: number;
  readonly heading: number;
  constructor(
    readonly width: number,
    readonly height: number,
    center: MapPoint,
    scale: number,
    heading = 0,
  ) {
    const smallest = Math.min(MAXIMUM_SCALE, Math.max(width, height) / WORLD);
    this.scale = Math.min(MAXIMUM_SCALE, Math.max(smallest, scale));
    this.heading = normalized(heading);
    const margin = Math.min(WORLD, this.visible().height) * HALF;
    this.center = {
      x: wrappedX(center.x),
      y: Math.min(WORLD - margin, Math.max(margin, center.y)),
    };
  }

  /** The largest view of the whole rectangle inside the padding, centered on it. */
  static fitting(
    [width, height]: Point,
    rect: MapRect,
    [top, left, bottom, right]: Insets = NO_INSETS,
  ): Viewport {
    const across = Math.max(1, width - left - right),
      down = Math.max(1, height - top - bottom);
    const smallest = Math.max(width, height) / WORLD;
    const scale = Math.min(
      MAXIMUM_SCALE,
      Math.max(smallest, Math.min(across / rect.width, down / rect.height)),
    );
    const center = {
      x: rect.x + rect.width * HALF + ((right - left) * HALF) / scale,
      y: rect.y + rect.height * HALF + ((bottom - top) * HALF) / scale,
    };
    return new Viewport(width, height, center, scale);
  }

  with(changes: {
    readonly size?: Point;
    readonly center?: MapPoint;
    readonly scale?: number;
    readonly heading?: number;
  }): Viewport {
    const [width, height] = changes.size ?? [this.width, this.height];
    return new Viewport(
      width,
      height,
      changes.center ?? this.center,
      changes.scale ?? this.scale,
      changes.heading ?? this.heading,
    );
  }
  same({ center, scale, heading, width, height }: Viewport): boolean {
    return (
      center.x === this.center.x &&
      center.y === this.center.y &&
      scale === this.scale &&
      heading === this.heading &&
      width === this.width &&
      height === this.height
    );
  }

  /** The size of the upright rectangle around what is shown, in map points. */
  private visible(): { readonly width: number; readonly height: number } {
    const angle = radians(this.heading),
      sine = Math.abs(Math.sin(angle)),
      cosine = Math.abs(Math.cos(angle));
    return {
      width: (this.width * cosine + this.height * sine) / this.scale,
      height: (this.width * sine + this.height * cosine) / this.scale,
    };
  }
  get rect(): MapRect {
    const { width, height } = this.visible();
    return { x: this.center.x - width * HALF, y: this.center.y - height * HALF, width, height };
  }
  /** Where the map puts a point of the world: its copy nearest to the center. */
  toView({ x, y }: MapPoint): Point {
    const angle = -radians(this.heading),
      sine = Math.sin(angle),
      cosine = Math.cos(angle);
    const east = (nearest(x, this.center.x, WORLD) - this.center.x) * this.scale,
      south = (y - this.center.y) * this.scale;
    return [
      this.width * HALF + east * cosine - south * sine,
      this.height * HALF + east * sine + south * cosine,
    ];
  }
  /** The map point under a point of the view; one past the 180th meridian is past the world. */
  toMap([x, y]: Readonly<Point>): MapPoint {
    const angle = radians(this.heading),
      sine = Math.sin(angle),
      cosine = Math.cos(angle);
    const right = (x - this.width * HALF) / this.scale,
      down = (y - this.height * HALF) / this.scale;
    return {
      x: this.center.x + right * cosine - down * sine,
      y: this.center.y + right * sine + down * cosine,
    };
  }

  panned([dx, dy]: Readonly<Point>): Viewport {
    return this.with({ center: this.toMap([this.width * HALF - dx, this.height * HALF - dy]) });
  }
  /** Zooms by a factor and turns by degrees while the map point under `anchor` stays there. */
  transformed(factor: number, turn: number, anchor: Readonly<Point>): Viewport {
    const held = this.toMap(anchor),
      next = this.with({ scale: this.scale * factor, heading: this.heading + turn }),
      moved = next.toMap(anchor);
    return next.with({
      center: { x: next.center.x + held.x - moved.x, y: next.center.y + held.y - moved.y },
    });
  }
  /** The view a part of the way to another one of the same size, by the shortest route. */
  toward(end: Viewport, part: number): Viewport {
    if (part >= 1) return end;
    const mix = (from: number, to: number): number => from + (to - from) * part;
    const { center, scale, heading } = this;
    return new Viewport(
      end.width,
      end.height,
      {
        x: mix(center.x, nearest(end.center.x, center.x, WORLD)),
        y: mix(center.y, end.center.y),
      },
      scale * (end.scale / scale) ** part,
      mix(heading, nearest(end.heading, heading, FULL_TURN)),
    );
  }

  /** The height in meters of a camera that looks straight down on this view. */
  get altitude(): number {
    const meters = metersPerMapPoint(coordinate(this.center).latitude);
    return (((this.height * HALF) / this.scale) * meters) / Math.tan(HALF_VIEW_ANGLE);
  }
  /** The scale a camera at a height in meters gives this view. */
  scaleAt(altitude: number, latitude: number): number {
    const span = (altitude * Math.tan(HALF_VIEW_ANGLE)) / metersPerMapPoint(latitude);
    return span > 0 ? (this.height * HALF) / span : MAXIMUM_SCALE;
  }
}
