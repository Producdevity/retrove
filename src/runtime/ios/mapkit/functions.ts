import { doubleBits, floatBits, floatFromBits } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import { distance } from "../services/location-values";
import * as rects from "./map-rect";
import {
  coordinate,
  mapPoint,
  metersPerMapPoint,
  regionForRect,
  regionWithDistance,
  roadWidth,
  WORLD,
  WORLD_RECT,
  type MapPoint,
  type MapRect,
} from "./projection";
import {
  coordinateAt,
  coordinateDoubles,
  doubleAt,
  DOUBLE_BYTES,
  pointAt,
  pointDoubles,
  rectAt,
  rectDoubles,
  regionDoubles,
  Words,
  WORDS_PER_DOUBLE,
  writeDoubles,
} from "./values";

/** A structure is returned through the pointer in r0, so its function's arguments start in r1. */
const FIRST = 1;

export const metersBetween = (first: MapPoint, second: MapPoint): number =>
  distance(coordinate(first), coordinate(second));

/** The exported geometry functions; the others of MapKit's are inlined into apps. */
export function mapFunctions(write: (address: number, value: number) => void): GuestFunctions {
  const store = (address: number, values: readonly number[]) =>
    writeDoubles({ write }, address, values);
  const afterRect = FIRST + Words.Rect;
  const twoRects = (combine: (first: MapRect, second: MapRect) => MapRect) => (a: GuestArguments) =>
    store(a(0), rectDoubles(combine(rectAt(a, FIRST), rectAt(a, afterRect))));
  const moved =
    (change: (rect: MapRect, dx: number, dy: number) => MapRect) => (a: GuestArguments) =>
      store(
        a(0),
        rectDoubles(
          change(
            rectAt(a, FIRST),
            doubleAt(a, afterRect),
            doubleAt(a, afterRect + WORDS_PER_DOUBLE),
          ),
        ),
      );
  return {
    _MKMapPointForCoordinate: (a) => store(a(0), pointDoubles(mapPoint(coordinateAt(a, FIRST)))),
    _MKCoordinateForMapPoint: (a) => store(a(0), coordinateDoubles(coordinate(pointAt(a, FIRST)))),
    _MKCoordinateRegionForMapRect: (a) =>
      store(a(0), regionDoubles(regionForRect(rectAt(a, FIRST)))),
    _MKCoordinateRegionMakeWithDistance: (a) => {
      const north = FIRST + Words.Coordinate;
      const region = regionWithDistance(
        coordinateAt(a, FIRST),
        doubleAt(a, north),
        doubleAt(a, north + WORDS_PER_DOUBLE),
      );
      store(a(0), regionDoubles(region));
    },
    _MKMetersPerMapPointAtLatitude: (a) => doubleBits(metersPerMapPoint(doubleAt(a, 0))),
    _MKMapPointsPerMeterAtLatitude: (a) => doubleBits(1 / metersPerMapPoint(doubleAt(a, 0))),
    _MKMetersBetweenMapPoints: (a) =>
      doubleBits(metersBetween(pointAt(a), pointAt(a, Words.Point))),
    _MKRoadWidthAtZoomScale: (a) => floatBits(roadWidth(floatFromBits(a(0)))),
    _MKMapRectUnion: twoRects(rects.union),
    _MKMapRectIntersection: twoRects(rects.intersection),
    _MKMapRectInset: moved(rects.inset),
    _MKMapRectOffset: moved(rects.offset),
    _MKMapRectDivide: (a) => {
      const slice = a(Words.Rect),
        rest = a(Words.Rect + 1),
        amount = Words.Rect + WORDS_PER_DOUBLE;
      const [first, second] = rects.divide(
        rectAt(a),
        doubleAt(a, amount),
        a(amount + WORDS_PER_DOUBLE),
      );
      if (slice) store(slice, rectDoubles(first));
      if (rest) store(rest, rectDoubles(second));
    },
    _MKMapRectRemainder: (a) => store(a(0), rectDoubles(rects.remainder(rectAt(a, FIRST)))),
    _MKMapRectContainsPoint: (a) => Number(rects.containsPoint(rectAt(a), pointAt(a, Words.Rect))),
    _MKMapRectContainsRect: (a) => Number(rects.containsRect(rectAt(a), rectAt(a, Words.Rect))),
    _MKMapRectIntersectsRect: (a) => Number(rects.intersects(rectAt(a), rectAt(a, Words.Rect))),
    _MKMapRectSpans180thMeridian: (a) => Number(rects.spansMeridian(rectAt(a))),
  };
}

/** MKMapSizeWorld and the two constant rectangles, written once they are asked for. */
export function mapData(host: {
  zero(size: number): number;
  write(address: number, value: number): void;
}): (symbol: string) => number | undefined {
  const values = new Map<string, readonly number[]>([
    ["_MKMapSizeWorld", [WORLD, WORLD]],
    ["_MKMapRectWorld", rectDoubles(WORLD_RECT)],
    ["_MKMapRectNull", rectDoubles(rects.NULL_RECT)],
  ]);
  const addresses = new Map<string, number>();
  return (symbol) => {
    const doubles = values.get(symbol);
    if (!doubles) return undefined;
    let address = addresses.get(symbol);
    if (address === undefined) {
      address = host.zero(doubles.length * DOUBLE_BYTES);
      writeDoubles(host, address, doubles);
      addresses.set(symbol, address);
    }
    return address;
  };
}
