import { doubleBits, doubleFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { structureMethod, type UIKitHost } from "../uikit/host";

type LocationHost = Pick<UIKitHost, "hostClass" | "method" | "structure" | "destroy" | "write">;
const CLASS = "CLLocation";
const EARTH_DIAMETER_METERS = 12_742_000;
const HALVES = 2;
const HALF_TURN_DEGREES = 180;
const DOUBLE_BYTES = 8;
/** Core Location marks course, speed and vertical accuracy it does not know with -1. */
const UNKNOWN = -1;
/** Argument words of initWithLatitude:longitude: and initWithCoordinate:altitude:… */
const Word = { Latitude: 0, Longitude: 2, Altitude: 4, Horizontal: 6, Vertical: 8 } as const;

interface Location {
  readonly latitude: number;
  readonly longitude: number;
  readonly altitude: number;
  readonly horizontal: number;
  readonly vertical: number;
}
const ORIGIN: Location = {
  latitude: 0,
  longitude: 0,
  altitude: 0,
  horizontal: 0,
  vertical: UNKNOWN,
};

/** A CLLocationCoordinate2D passed by value: latitude then longitude, two words each. */
export function coordinateAt(
  args: (index: number) => number,
  first: number,
): Pick<Location, "latitude" | "longitude"> {
  return {
    latitude: doubleFromBits(args(first + Word.Latitude), args(first + Word.Latitude + 1)),
    longitude: doubleFromBits(args(first + Word.Longitude), args(first + Word.Longitude + 1)),
  };
}

/** Great-circle distance in meters. */
export function distance(
  from: Pick<Location, "latitude" | "longitude">,
  to: Pick<Location, "latitude" | "longitude">,
): number {
  const radians = (degrees: number) => (degrees * Math.PI) / HALF_TURN_DEGREES,
    haversine = (degrees: number) => (1 - Math.cos(radians(degrees))) / HALVES;
  const a =
    haversine(to.latitude - from.latitude) +
    Math.cos(radians(from.latitude)) *
      Math.cos(radians(to.latitude)) *
      haversine(to.longitude - from.longitude);
  return EARTH_DIAMETER_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** CLLocation objects that apps create; the device itself never reports one. */
export function installLocationValues(host: LocationHost): void {
  host.hostClass(CLASS, "NSObject");
  const locations = new Map<number, Location>();
  const get = (self: number) => locations.get(self) ?? ORIGIN;
  host.method(CLASS, false, "initWithLatitude:longitude:", (self, args) => {
    const double = (index: number) => doubleFromBits(args(index), args(index + 1));
    locations.set(self, {
      ...ORIGIN,
      latitude: double(Word.Latitude),
      longitude: double(Word.Longitude),
    });
    return self;
  });
  host.method(
    CLASS,
    false,
    "initWithCoordinate:altitude:horizontalAccuracy:verticalAccuracy:timestamp:",
    (self, args) => {
      const double = (index: number) => doubleFromBits(args(index), args(index + 1));
      locations.set(self, {
        latitude: double(Word.Latitude),
        longitude: double(Word.Longitude),
        altitude: double(Word.Altitude),
        horizontal: double(Word.Horizontal),
        vertical: double(Word.Vertical),
      });
      return self;
    },
  );
  host.structure(
    CLASS,
    false,
    "coordinate",
    structureMethod((self, _args, destination) => {
      const { latitude, longitude } = get(self);
      [latitude, longitude].forEach((value, index) => {
        const words = new Uint32Array(Float64Array.of(value).buffer);
        words.forEach((word, half) =>
          host.write(
            destination + index * DOUBLE_BYTES + half * Uint32Array.BYTES_PER_ELEMENT,
            word,
          ),
        );
      });
    }),
  );
  host.method(CLASS, false, "altitude", (self) => doubleBits(get(self).altitude));
  host.method(CLASS, false, "horizontalAccuracy", (self) => doubleBits(get(self).horizontal));
  host.method(CLASS, false, "verticalAccuracy", (self) => doubleBits(get(self).vertical));
  for (const name of ["course", "speed"])
    host.method(CLASS, false, name, () => doubleBits(UNKNOWN));
  for (const selector of ["distanceFromLocation:", "getDistanceFrom:"])
    host.method(CLASS, false, selector, (self, args) =>
      doubleBits(args(Argument.First) ? distance(get(self), get(args(Argument.First))) : 0),
    );
  host.method(CLASS, false, "dealloc", (self) => {
    locations.delete(self);
    host.destroy(self);
  });
  host.hostClass("CLHeading", "NSObject");
  for (const name of ["trueHeading", "magneticHeading", "headingAccuracy"])
    host.method("CLHeading", false, name, () => doubleBits(UNKNOWN));
}
