import { floatBits, floatFromBits } from "../abi/scalars";
import { installInstanceValues } from "../objc/instance-values";
import { MapClass } from "./constants";
import { metersBetween } from "./functions";
import { forgetDestroyed, type MapHost } from "./host";
import { degrees, FULL_TURN, mapPoint, type Coordinate } from "./projection";
import {
  coordinateAt,
  coordinateDoubles,
  coordinateFrom,
  doubleAt,
  doublesMethod,
  Words,
} from "./values";
import type { Viewport } from "./viewport";

const { Camera: CAMERA } = MapClass;
const COORDINATE_DOUBLES = 2;
const EyeArgument = {
  Eye: Words.Coordinate,
  Altitude: Words.Coordinate + Words.Coordinate,
} as const;

/** The compass direction on the map from one place to another, in degrees. */
function heading(from: Coordinate, to: Coordinate): number {
  const start = mapPoint(from),
    end = mapPoint(to);
  const angle = degrees(Math.atan2(end.x - start.x, start.y - end.y));
  return angle < 0 ? angle + FULL_TURN : angle;
}

export interface Cameras {
  /** An autoreleased camera that sees what the map shows. */
  of(viewport: Viewport, center: Coordinate): number;
  read(
    camera: number,
  ): Promise<{ readonly center: Coordinate; readonly altitude: number; readonly heading: number }>;
}

export function installCamera(host: MapHost): Cameras {
  host.hostClass(CAMERA, "NSObject");
  const values = installInstanceValues(host, CAMERA, {
    doubles: { altitude: 0, heading: 0 },
    words: { pitch: 0 },
  });
  const centers = new Map<number, Coordinate>();
  forgetDestroyed(host, centers);
  doublesMethod(host, CAMERA, "centerCoordinate", (self) =>
    coordinateDoubles(centers.get(self) ?? { latitude: 0, longitude: 0 }),
  );
  host.method(CAMERA, false, "setCenterCoordinate:", (self, args) => {
    centers.set(self, coordinateAt(args));
  });
  const make = (center: Coordinate, altitude: number, direction: number, pitch: number): number => {
    const camera = host.alloc(host.classNamed(CAMERA));
    centers.set(camera, center);
    values.set(camera, "altitude", altitude);
    values.set(camera, "heading", direction);
    values.set(camera, "pitch", floatBits(pitch));
    return camera;
  };
  host.method(CAMERA, true, "camera", async (self) =>
    host.autorelease(await host.object(host.alloc(self), "init")),
  );
  host.method(
    CAMERA,
    true,
    "cameraLookingAtCenterCoordinate:fromEyeCoordinate:eyeAltitude:",
    (_self, args) => {
      const center = coordinateAt(args),
        eye = coordinateAt(args, EyeArgument.Eye),
        altitude = doubleAt(args, EyeArgument.Altitude);
      const distance = metersBetween(mapPoint(eye), mapPoint(center));
      const direction = distance > 0 ? heading(eye, center) : 0;
      return host.autorelease(
        make(center, altitude, direction, degrees(Math.atan2(distance, altitude))),
      );
    },
  );
  host.method(CAMERA, false, "copyWithZone:", (self) =>
    make(
      centers.get(self) ?? { latitude: 0, longitude: 0 },
      values.double(self, "altitude"),
      values.double(self, "heading"),
      floatFromBits(values.get(self, "pitch")),
    ),
  );
  return {
    of: (viewport, center) =>
      host.autorelease(make(center, viewport.altitude, viewport.heading, 0)),
    read: async (camera) => ({
      center: coordinateFrom(
        await host.doubles(camera, "centerCoordinate", [], COORDINATE_DOUBLES),
      ),
      altitude: values.double(camera, "altitude"),
      heading: values.double(camera, "heading"),
    }),
  };
}
