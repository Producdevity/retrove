import { doubleBits } from "../abi/scalars";
import { Argument, type GuestArguments } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { holdCopy } from "../services/host";
import { HALF, MapClass, TWICE } from "./constants";
import { geodesic } from "./geodesic";
import { forgetDestroyed, type MapHost } from "./host";
import { bounding, intersects, NULL_RECT } from "./map-rect";
import {
  coordinate,
  mapPoint,
  metersPerMapPoint,
  type Coordinate,
  type MapPoint,
  type MapRect,
} from "./projection";
import {
  coordinateAt,
  coordinateDoubles,
  DOUBLE_BYTES,
  doubleAt,
  doublesMethod,
  pointDoubles,
  readPairs,
  rectAt,
  rectDoubles,
  Words,
  writeDoubles,
} from "./values";

const POINT_ANNOTATION = "MKPointAnnotation";
const GEODESIC = "MKGeodesicPolyline";
const PAIR_BYTES = TWICE * DOUBLE_BYTES;

/** What an overlay covers: the points of a line or polygon, or a circle. */
export interface Shape {
  readonly bounds: MapRect;
  readonly points: readonly MapPoint[];
  /** The guest array of the points. */
  readonly address: number;
  /** A retained NSArray of MKPolygon. */
  readonly interior: number;
  readonly radius: number;
}
const EMPTY: Shape = { bounds: NULL_RECT, points: [], address: 0, interior: 0, radius: 0 };
export interface Shapes {
  get(self: number): Shape;
}
const middle = ({ x, y, width, height }: MapRect): MapPoint => ({
  x: x + width * HALF,
  y: y + height * HALF,
});

/** MKShape, whose title and subtitle every annotation and overlay class of MapKit's has. */
function installShape(host: MapHost): void {
  const { Shape: SHAPE } = MapClass;
  host.hostClass(SHAPE, "NSObject");
  const values = installInstanceValues(host, SHAPE, { objects: ["title", "subtitle"] });
  for (const [name, setter] of [
    ["title", "setTitle:"],
    ["subtitle", "setSubtitle:"],
  ] as const)
    host.method(SHAPE, false, setter, (self, args) =>
      holdCopy(host, values, self, name, args(Argument.First)),
    );
  doublesMethod(host, SHAPE, "coordinate", () => [0, 0]);
  host.hostClass(POINT_ANNOTATION, SHAPE);
  host.method(POINT_ANNOTATION, false, "init", (self) => self);
  const coordinates = new Map<number, Coordinate>();
  forgetDestroyed(host, coordinates);
  doublesMethod(host, POINT_ANNOTATION, "coordinate", (self) =>
    coordinateDoubles(coordinates.get(self) ?? { latitude: 0, longitude: 0 }),
  );
  host.method(POINT_ANNOTATION, false, "setCoordinate:", (self, args) => {
    coordinates.set(self, coordinateAt(args));
  });
}

/** What the line, polygon and circle classes share as overlays. */
function installOverlay(host: MapHost, className: string, shape: Shapes["get"]): void {
  doublesMethod(host, className, "boundingMapRect", (self) => rectDoubles(shape(self).bounds));
  doublesMethod(host, className, "coordinate", (self) =>
    coordinateDoubles(coordinate(middle(shape(self).bounds))),
  );
  host.method(className, false, "intersectsMapRect:", (self, args) =>
    Number(intersects(shape(self).bounds, rectAt(args))),
  );
  host.method(className, false, "canReplaceMapContent", () => 0);
}

function installCircle(host: MapHost, shapes: Map<number, Shape>): void {
  const create = (self: number, center: MapPoint, points: number, radius: number): number => {
    const circle = host.alloc(self),
      side = points * TWICE;
    const bounds = { x: center.x - points, y: center.y - points, width: side, height: side };
    shapes.set(circle, { ...EMPTY, bounds, radius });
    return host.autorelease(circle);
  };
  host.method(MapClass.Circle, true, "circleWithCenterCoordinate:radius:", (self, args) => {
    const center = coordinateAt(args),
      radius = doubleAt(args, Words.Coordinate);
    return create(self, mapPoint(center), radius / metersPerMapPoint(center.latitude), radius);
  });
  host.method(MapClass.Circle, true, "circleWithMapRect:", (self, args) => {
    const rect = rectAt(args),
      center = middle(rect),
      points = Math.max(rect.width, rect.height) * HALF;
    return create(self, center, points, points * metersPerMapPoint(coordinate(center).latitude));
  });
  host.method(MapClass.Circle, false, "radius", (self) =>
    doubleBits(shapes.get(self)?.radius ?? 0),
  );
}

type Trace = (points: readonly MapPoint[]) => readonly MapPoint[];
/** The factories of a class made from an array of points or coordinates. */
function installFactories(
  host: MapHost,
  shapes: Map<number, Shape>,
  className: string,
  noun: string,
  suffix: "" | "interiorPolygons:",
  trace: Trace = (points) => points,
): void {
  const { memory, ownership } = host.core;
  const create = (self: number, args: GuestArguments, points: readonly MapPoint[]): number => {
    const shape = host.alloc(self),
      line = trace(points),
      interior = suffix ? args(Argument.Third) : 0;
    const address = line.length ? memory.zero(line.length * PAIR_BYTES) : 0;
    writeDoubles(host, address, line.flatMap(pointDoubles));
    if (address) ownership.owned.get(shape)?.buffers.push(address);
    if (interior) host.retain(interior);
    shapes.set(shape, { ...EMPTY, bounds: bounding(line), points: line, address, interior });
    return host.autorelease(shape);
  };
  const pairs = (args: GuestArguments) =>
    readPairs(memory.read, args(Argument.First), args(Argument.Second));
  host.method(className, true, `${noun}WithPoints:count:${suffix}`, (self, args) =>
    create(
      self,
      args,
      pairs(args).map(([x, y]) => ({ x, y })),
    ),
  );
  host.method(className, true, `${noun}WithCoordinates:count:${suffix}`, (self, args) =>
    create(
      self,
      args,
      pairs(args).map(([latitude, longitude]) => mapPoint({ latitude, longitude })),
    ),
  );
}

function installMultiPoint(host: MapHost, shapes: Map<number, Shape>): void {
  const { MultiPoint, Polygon, Polyline } = MapClass;
  const get = (self: number): Shape => shapes.get(self) ?? EMPTY;
  host.method(MultiPoint, false, "points", (self) => get(self).address);
  host.method(MultiPoint, false, "pointCount", (self) => get(self).points.length);
  host.method(MultiPoint, false, "getCoordinates:range:", (self, args) => {
    const { points } = get(self),
      first = args(Argument.Second),
      count = args(Argument.Third);
    if (first + count > points.length)
      host.invalid(`Range {${first}, ${count}} exceeds the ${points.length} points of the shape`);
    const chosen = points.slice(first, first + count);
    writeDoubles(
      host,
      args(Argument.First),
      chosen.flatMap((point) => coordinateDoubles(coordinate(point))),
    );
  });
  host.method(MultiPoint, false, "dealloc", async (self) => {
    const { interior } = get(self);
    shapes.delete(self);
    if (interior) await host.release(interior);
    await host.deallocAs(MapClass.Shape, self);
  });
  installFactories(host, shapes, Polyline, "polyline", "");
  installFactories(host, shapes, GEODESIC, "polyline", "", geodesic);
  installFactories(host, shapes, Polygon, "polygon", "");
  installFactories(host, shapes, Polygon, "polygon", "interiorPolygons:");
  host.method(Polygon, false, "interiorPolygons", (self) => get(self).interior);
}

export function installShapes(host: MapHost): Shapes {
  const { Shape: SHAPE, MultiPoint, Polyline, Polygon, Circle } = MapClass;
  installShape(host);
  host.hostClass(MultiPoint, SHAPE);
  host.hostClass(Polyline, MultiPoint);
  host.hostClass(GEODESIC, Polyline);
  host.hostClass(Polygon, MultiPoint);
  host.hostClass(Circle, SHAPE);
  const shapes = new Map<number, Shape>();
  forgetDestroyed(host, shapes);
  const get = (self: number): Shape => shapes.get(self) ?? EMPTY;
  for (const name of [Polyline, Polygon, Circle]) installOverlay(host, name, get);
  installMultiPoint(host, shapes);
  installCircle(host, shapes);
  return { get };
}
