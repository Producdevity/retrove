import { expect, test } from "vite-plus/test";
import { geodesic } from "./geodesic";
import * as rects from "./map-rect";
import {
  coordinate,
  mapPoint,
  metersPerMapPoint,
  rectForRegion,
  regionForRect,
  regionWithDistance,
  WORLD,
  WORLD_RECT,
} from "./projection";

const at = (latitude: number, longitude: number) => ({ latitude, longitude });
const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
/** The latitude where the square Mercator map ends: atan(sinh(π)). */
const EDGE_LATITUDE = 85.051_128_779_8;

test("the world is 2^28 map points on a side, with the equator and Greenwich in its middle", () => {
  expect(WORLD).toBe(268_435_456);
  expect(mapPoint(at(0, 0))).toEqual({ x: 134_217_728, y: 134_217_728 });
  expect(mapPoint(at(0, -180))).toEqual({ x: 0, y: 134_217_728 });
  expect(mapPoint(at(0, 90)).x).toBe(201_326_592);
  // ln(tan(45° + 45°/2)) = 0.881373587 and 2^28 / 2π = 42722829.
  expect(mapPoint(at(45, 0)).y).toBeCloseTo(134_217_728 - 42_722_829.29 * 0.881_373_587, 0);
  expect(mapPoint(at(EDGE_LATITUDE, 0)).y).toBeCloseTo(0, 1);
  expect(mapPoint(at(90, 0)).y).toBe(0);
  expect(mapPoint(at(-90, 180))).toEqual({ x: WORLD, y: WORLD });
  expect(mapPoint(at(91, 0))).toEqual({ x: -1, y: -1 });
});

test("map points turn back into their coordinates, also past the 180th meridian", () => {
  for (const place of [at(52.37, 4.9), at(-33.86, 151.2), at(37.33, -122.03)]) {
    const back = coordinate(mapPoint(place));
    expect(back.latitude).toBeCloseTo(place.latitude, 9);
    expect(back.longitude).toBeCloseTo(place.longitude, 9);
  }
  expect(coordinate({ x: WORLD, y: WORLD / 2 }).longitude).toBe(180);
  expect(coordinate({ x: WORLD * 1.25, y: WORLD / 2 }).longitude).toBe(-90);
  expect(coordinate({ x: -WORLD / 4, y: WORLD / 2 }).longitude).toBe(90);
});

test("a map point at the equator is the circumference of the earth divided by the world", () => {
  // 40075016.686 m / 268435456
  expect(metersPerMapPoint(0)).toBeCloseTo(0.149_291_070_7, 9);
  expect(metersPerMapPoint(60)).toBeCloseTo(0.074_645_535_4, 9);
});

test("regions and rectangles undo one another, and distances become degrees", () => {
  const world = regionForRect(WORLD_RECT);
  expect(world.center.latitude).toBeCloseTo(0);
  expect(world.longitudeDelta).toBe(360);
  expect(world.latitudeDelta).toBeCloseTo(2 * EDGE_LATITUDE, 8);
  const region = { center: at(52, 5), latitudeDelta: 4, longitudeDelta: 6 };
  const back = regionForRect(rectForRegion(region));
  expect(back.center.latitude).toBeCloseTo(52, 9);
  expect(back.center.longitude).toBeCloseTo(5, 9);
  expect(back.latitudeDelta).toBeCloseTo(4, 9);
  expect(back.longitudeDelta).toBeCloseTo(6, 9);
  // One degree of the equator is 111319.49 m, and at 60° half of that.
  const distance = regionWithDistance(at(60, 0), 111_319.490_793, 111_319.490_793);
  expect(distance.latitudeDelta).toBeCloseTo(1, 9);
  expect(distance.longitudeDelta).toBeCloseTo(2, 9);
});

test("rectangles combine as those of Core Graphics do, with a null one for nothing", () => {
  const [a, b] = [rect(0, 0, 10, 10), rect(5, 4, 10, 10)];
  expect(rects.union(a, b)).toEqual(rect(0, 0, 15, 14));
  expect(rects.union(rects.NULL_RECT, b)).toEqual(b);
  expect(rects.intersection(a, b)).toEqual(rect(5, 4, 5, 6));
  expect(rects.intersection(a, rect(10, 0, 5, 5))).toEqual(rects.NULL_RECT);
  expect(rects.inset(a, 2, -1)).toEqual(rect(2, -1, 6, 12));
  expect(rects.inset(a, 6, 0)).toEqual(rects.NULL_RECT);
  expect(rects.offset(a, 3, 4)).toEqual(rect(3, 4, 10, 10));
  expect(rects.containsPoint(a, { x: 0, y: 9 })).toBe(true);
  expect(rects.containsPoint(a, { x: 10, y: 0 })).toBe(false);
  expect(rects.containsRect(a, rect(2, 2, 8, 8))).toBe(true);
  expect(rects.containsRect(a, b)).toBe(false);
  expect(rects.divide(a, 3, 0)).toEqual([rect(0, 0, 3, 10), rect(3, 0, 7, 10)]);
  expect(rects.divide(a, 3, 1)).toEqual([rect(0, 0, 10, 3), rect(0, 3, 10, 7)]);
  expect(rects.divide(a, 3, 2)).toEqual([rect(7, 0, 3, 10), rect(0, 0, 7, 10)]);
  expect(rects.divide(a, 30, 3)).toEqual([rect(0, 0, 10, 10), rect(0, 0, 10, 0)]);
});

test("a rectangle past the 180th meridian has a remainder on the other side", () => {
  expect(rects.spansMeridian(rect(10, 0, 10, 10))).toBe(false);
  expect(rects.remainder(rect(10, 0, 10, 10))).toEqual(rects.NULL_RECT);
  expect(rects.remainder(rect(WORLD - 4, 0, 10, 10))).toEqual(rect(0, 0, 6, 10));
  expect(rects.remainder(rect(-4, 0, 10, 10))).toEqual(rect(WORLD - 4, 0, 4, 10));
});

test("a geodesic bends to the pole and goes the short way over the 180th meridian", () => {
  const line = geodesic([mapPoint(at(50, -120)), mapPoint(at(50, 120))]);
  expect(line.length).toBeGreaterThan(50);
  const middle = coordinate(line[Math.floor(line.length / 2)] ?? { x: 0, y: 0 });
  // Half of a 120° difference: tan φ = tan 50° / cos 60°.
  expect(middle.latitude).toBeCloseTo(67.24, 1);
  expect(line.at(-1)?.x).toBeCloseTo(mapPoint(at(50, 120)).x - WORLD, 3);
});
