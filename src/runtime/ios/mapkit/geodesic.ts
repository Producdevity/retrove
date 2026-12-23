import {
  HALF_TURN,
  coordinate,
  degrees,
  mapPoint,
  radians,
  WORLD,
  type MapPoint,
} from "./projection";

/** The arc between two points of a geodesic line, in radians: about 60 km. */
const STEP = 0.01;
interface Vector {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
const vector = (point: MapPoint): Vector => {
  const { latitude, longitude } = coordinate(point);
  const [north, east] = [radians(latitude), radians(longitude)];
  return {
    x: Math.cos(north) * Math.cos(east),
    y: Math.cos(north) * Math.sin(east),
    z: Math.sin(north),
  };
};
const unit = (value: number): number => Math.min(1, Math.max(-1, value));

/** The points between the ends of the great circle arc from one point to another. */
function between(start: MapPoint, end: MapPoint): MapPoint[] {
  const from = vector(start),
    to = vector(end);
  const arc = Math.acos(unit(from.x * to.x + from.y * to.y + from.z * to.z)),
    steps = Math.ceil(arc / STEP);
  return Array.from({ length: Math.max(0, steps - 1) }, (_, index) => {
    const part = (index + 1) / steps,
      near = Math.sin((1 - part) * arc) / Math.sin(arc),
      far = Math.sin(part * arc) / Math.sin(arc);
    const mix = (axis: keyof Vector): number => near * from[axis] + far * to[axis];
    return mapPoint({
      latitude: degrees(Math.asin(unit(mix("z")))),
      longitude: Math.max(-HALF_TURN, degrees(Math.atan2(mix("y"), mix("x")))),
    });
  });
}
/** `x` moved by whole worlds to be the nearest to `previous`, so a line crosses the 180th meridian. */
const continued = (x: number, previous: number): number =>
  x - Math.round((x - previous) / WORLD) * WORLD;

/** Points along the shortest way over the globe from each point to the next. */
export function geodesic(points: readonly MapPoint[]): MapPoint[] {
  const line: MapPoint[] = [];
  const add = ({ x, y }: MapPoint): void => {
    const previous = line.at(-1);
    line.push({ x: previous ? continued(x, previous.x) : x, y });
  };
  points.forEach((end, index) => {
    const start = points[index - 1];
    if (start) for (const point of between(start, end)) add(point);
    add(end);
  });
  return line;
}
