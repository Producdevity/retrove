import { doubleBits, doubleFromBits, writeDouble } from "../abi/scalars";
import { Argument } from "../objc/host";
import { installInstanceValues, type InstanceValues } from "../objc/instance-values";
import { pointerResult } from "../objc/runtime-types";
import { structureMethod, type UIKitHost } from "../uikit/host";
import { BEACON_KEY, beaconAdvertisement, MEASURED_POWER } from "./beacon-advertisement";
import type { ServiceHost } from "./host";
import { coordinateAt, distance } from "./location-values";

type RegionHost = ServiceHost & Pick<UIKitHost, "structure"> & { data(bytes: Uint8Array): number };
const REGION = "CLRegion";
const CIRCULAR = "CLCircularRegion";
const BEACON_REGION = "CLBeaconRegion";
const BEACON = "CLBeacon";
const DOUBLE_BYTES = 8;
/** CLLocationCoordinate2DInvalid, which a region with no center reports. */
const INVALID_DEGREES = -180;
/** CLBeacon marks an accuracy it could not measure with -1. */
const UNKNOWN_ACCURACY = -1;
/** Argument words of initWithCenter:radius:identifier: and containsCoordinate:. */
const Word = { Latitude: 0, Longitude: 2, Radius: 4, Identifier: 6 } as const;
/** Argument positions of the beacon initializers, which take an optional major and minor. */
const BeaconArgument = { Uuid: 0, Major: 1 } as const;
/** How many of major and minor a beacon initializer takes. */
const BeaconNumbers = { None: 0, Major: 1, MajorAndMinor: 2 } as const;

interface Circle {
  readonly latitude: number;
  readonly longitude: number;
  readonly radius: number;
}

/** Regions and beacons as data: nothing here ever enters, leaves or ranges. */
export function installLocationRegions(host: RegionHost): void {
  host.hostClass(REGION, "NSObject");
  host.hostClass(CIRCULAR, REGION);
  host.hostClass(BEACON_REGION, REGION);
  const circles = new Map<number, Circle>();
  const write = (address: number, value: number) => host.write(address, value);
  const region = installInstanceValues(
    host,
    REGION,
    { objects: ["identifier"], words: { notifyOnEntry: 1, notifyOnExit: 1 } },
    (self) => {
      circles.delete(self);
      host.destroy(self);
    },
  );
  const initCircle = async (self: number, args: (index: number) => number) => {
    circles.set(self, {
      ...coordinateAt(args, Word.Latitude),
      radius: doubleFromBits(args(Word.Radius), args(Word.Radius + 1)),
    });
    await region.hold(self, "identifier", args(Word.Identifier));
    return self;
  };
  host.method(REGION, false, "initCircularRegionWithCenter:radius:identifier:", initCircle);
  host.method(CIRCULAR, false, "initWithCenter:radius:identifier:", initCircle);
  host.structure(
    REGION,
    false,
    "center",
    structureMethod((self, _args, destination) => {
      const circle = circles.get(self);
      [circle?.latitude ?? INVALID_DEGREES, circle?.longitude ?? INVALID_DEGREES].forEach(
        (value, index) => writeDouble(write, destination + index * DOUBLE_BYTES, value),
      );
    }),
  );
  host.method(REGION, false, "radius", (self) => doubleBits(circles.get(self)?.radius ?? 0));
  host.method(REGION, false, "containsCoordinate:", (self, args) => {
    const circle = circles.get(self);
    return circle && distance(circle, coordinateAt(args, Argument.First)) <= circle.radius ? 1 : 0;
  });
  installBeacons(host, region);
}

function installBeacons(host: RegionHost, base: InstanceValues): void {
  const region = installInstanceValues(
    host,
    BEACON_REGION,
    {
      objects: ["proximityUUID", "major", "minor"],
      words: { notifyEntryStateOnDisplay: 0 },
    },
    (self) => host.deallocAs(REGION, self),
  );
  const unsigned = async (value: number): Promise<number> =>
    pointerResult(
      await host.send(host.classNamed("NSNumber"), "numberWithUnsignedShort:", [value]),
    );
  /** `numbers` is how many of major and minor the initializer takes. */
  const initializer =
    (numbers: number) => async (self: number, args: (index: number) => number) => {
      await region.hold(self, "proximityUUID", args(BeaconArgument.Uuid));
      for (const [index, name] of ["major", "minor"].slice(0, numbers).entries())
        await region.hold(self, name, await unsigned(args(BeaconArgument.Major + index)));
      await base.hold(self, "identifier", args(BeaconArgument.Major + numbers));
      return self;
    };
  host.method(
    BEACON_REGION,
    false,
    "initWithProximityUUID:identifier:",
    initializer(BeaconNumbers.None),
  );
  host.method(
    BEACON_REGION,
    false,
    "initWithProximityUUID:major:identifier:",
    initializer(BeaconNumbers.Major),
  );
  host.method(
    BEACON_REGION,
    false,
    "initWithProximityUUID:major:minor:identifier:",
    initializer(BeaconNumbers.MajorAndMinor),
  );
  host.method(BEACON_REGION, false, "peripheralDataWithMeasuredPower:", async (self, args) => {
    const uuid = region.get(self, "proximityUUID");
    if (!uuid) return 0;
    const power = args(Argument.First)
      ? pointerResult(await host.send(args(Argument.First), "charValue"))
      : MEASURED_POWER;
    const number = async (name: string) => {
      const value = region.get(self, name);
      return value ? pointerResult(await host.send(value, "unsignedShortValue")) : 0;
    };
    const text = host.text(pointerResult(await host.send(uuid, "UUIDString")));
    const data = beaconAdvertisement(text, await number("major"), await number("minor"), power);
    return pointerResult(
      await host.send(host.classNamed("NSMutableDictionary"), "dictionaryWithObject:forKey:", [
        host.data(data),
        host.string(BEACON_KEY),
      ]),
    );
  });
  host.hostClass(BEACON, "NSObject");
  installInstanceValues(host, BEACON, {
    objects: ["proximityUUID", "major", "minor"],
    words: { proximity: 0, rssi: 0 },
    doubles: { accuracy: UNKNOWN_ACCURACY },
  });
}
