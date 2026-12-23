import { HALF, TWICE } from "./constants";

/** MKMapSizeWorld: the side of the square Mercator world, 2^28 map points. */
export const WORLD = 268_435_456;
const HALF_WORLD = WORLD * HALF;
export const HALF_TURN = 180;
export const FULL_TURN = 360;
const QUARTER_TURN = 90;
/** The equatorial radius of WGS 84, on which web Mercator is built. */
const EARTH_RADIUS_METERS = 6_378_137;
const EARTH_CIRCUMFERENCE_METERS = TWICE * Math.PI * EARTH_RADIUS_METERS;
const POINTS_PER_RADIAN = WORLD / (TWICE * Math.PI);
const METERS_PER_DEGREE = EARTH_CIRCUMFERENCE_METERS / FULL_TURN;
/** The width in screen points of the roads that a line without a width follows. */
const ROAD_SCREEN_POINTS = 8;

export interface Coordinate {
  readonly latitude: number;
  readonly longitude: number;
}
export interface MapPoint {
  readonly x: number;
  readonly y: number;
}
export interface MapRect extends MapPoint {
  readonly width: number;
  readonly height: number;
}
export interface Region {
  readonly center: Coordinate;
  readonly latitudeDelta: number;
  readonly longitudeDelta: number;
}
export const WORLD_RECT: MapRect = { x: 0, y: 0, width: WORLD, height: WORLD };
const INVALID_POINT: MapPoint = { x: -1, y: -1 };

export const radians = (degrees: number): number => (degrees * Math.PI) / HALF_TURN;
export const degrees = (angle: number): number => (angle * HALF_TURN) / Math.PI;
const limited = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

export const validCoordinate = ({ latitude, longitude }: Coordinate): boolean =>
  Math.abs(latitude) <= QUARTER_TURN && Math.abs(longitude) <= HALF_TURN;

/** MKMapPointForCoordinate. Latitudes past the edge of the Mercator square end on that edge. */
export function mapPoint(coordinate: Coordinate): MapPoint {
  if (!validCoordinate(coordinate)) return INVALID_POINT;
  const northing = Math.atanh(Math.sin(radians(coordinate.latitude))) * POINTS_PER_RADIAN;
  return {
    x: ((coordinate.longitude + HALF_TURN) / FULL_TURN) * WORLD,
    y: limited(HALF_WORLD - northing, 0, WORLD),
  };
}
const latitudeAt = (y: number): number =>
  degrees(Math.atan(Math.sinh((HALF_WORLD - limited(y, 0, WORLD)) / POINTS_PER_RADIAN)));
/** A horizontal position on the world itself, for one past the 180th meridian. */
export const wrappedX = (x: number): number =>
  x >= 0 && x <= WORLD ? x : x - Math.floor(x / WORLD) * WORLD;
/** MKCoordinateForMapPoint. */
export const coordinate = ({ x, y }: MapPoint): Coordinate => ({
  latitude: latitudeAt(y),
  longitude: (wrappedX(x) / WORLD) * FULL_TURN - HALF_TURN,
});

/** MKCoordinateRegionForMapRect. */
export function regionForRect({ x, y, width, height }: MapRect): Region {
  return {
    center: coordinate({ x: x + width * HALF, y: y + height * HALF }),
    latitudeDelta: latitudeAt(y) - latitudeAt(y + height),
    longitudeDelta: (width / WORLD) * FULL_TURN,
  };
}
/** The map rectangle around the region's center that spans its degrees; undoes `regionForRect`. */
export function rectForRegion({ center, latitudeDelta, longitudeDelta }: Region): MapRect {
  const { x, y } = mapPoint(center);
  const tangent = Math.tan(radians(limited(latitudeDelta, 0, HALF_TURN) * HALF));
  const spread = Math.asinh(tangent / Math.cos(radians(center.latitude))) * POINTS_PER_RADIAN;
  const halfHeight = limited(spread, 0, HALF_WORLD),
    width = (limited(longitudeDelta, 0, FULL_TURN) / FULL_TURN) * WORLD;
  return { x: x - width * HALF, y: y - halfHeight, width, height: halfHeight * TWICE };
}
/** Whether an app may show this region; MKMapView raises for any other. */
export const validRegion = ({ center, latitudeDelta, longitudeDelta }: Region): boolean =>
  validCoordinate(center) &&
  latitudeDelta >= 0 &&
  latitudeDelta <= HALF_TURN &&
  longitudeDelta >= 0 &&
  longitudeDelta <= FULL_TURN;

export const metersPerMapPoint = (latitude: number): number =>
  (Math.cos(radians(latitude)) * EARTH_CIRCUMFERENCE_METERS) / WORLD;
/** MKCoordinateRegionMakeWithDistance. */
export function regionWithDistance(center: Coordinate, north: number, east: number): Region {
  const perDegree = METERS_PER_DEGREE * Math.cos(radians(center.latitude));
  return {
    center,
    latitudeDelta: Math.min(HALF_TURN, north / METERS_PER_DEGREE),
    longitudeDelta: Math.min(FULL_TURN, east / perDegree),
  };
}
/** MKRoadWidthAtZoomScale, in the map points an overlay draws in. */
export const roadWidth = (zoomScale: number): number => ROAD_SCREEN_POINTS / zoomScale;
