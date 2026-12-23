import { doubleBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { pointerResult } from "../objc/runtime-types";
import { delegateAccessors, failLater, type ServiceHost } from "./host";

export const LOCATION_ERROR_DOMAIN = "kCLErrorDomain";
const DOMAIN = LOCATION_ERROR_DOMAIN;
/** CLError codes; the user never grants location access, and no region or beacon is available. */
export const LocationError = {
  Denied: 1,
  Network: 2,
  RegionMonitoringDenied: 4,
  GeocodeCanceled: 10,
  DeferredFailed: 11,
  RangingUnavailable: 16,
} as const;
const CL_AUTHORIZATION_DENIED = 2;
const CLASS = "CLLocationManager";
/** CLActivityTypeOther and CLDeviceOrientationPortrait, the defaults. */
const ACTIVITY_OTHER = 1;
const ORIENTATION_PORTRAIT = 1;
/** kCLLocationAccuracyBest and kCLDistanceFilterNone, the defaults. */
const ACCURACY_BEST = -1;
const DISTANCE_FILTER_NONE = -1;
/** The heading filter defaults to one degree. */
const HEADING_FILTER_DEGREES = 1;
/** maximumRegionMonitoringDistance when region monitoring is unavailable. */
const NO_REGION_MONITORING = -1;
export const LocationSymbols: Readonly<Record<string, string>> = {
  _kCLErrorDomain: DOMAIN,
  _kCLErrorUserInfoAlternateRegionKey: "alternateRegion",
};
/** CLLocationAccuracy constants, exported as doubles in meters. */
export const LocationAccuracy: Readonly<Record<string, number>> = {
  _kCLLocationAccuracyBestForNavigation: -2,
  _kCLLocationAccuracyBest: ACCURACY_BEST,
  _kCLLocationAccuracyNearestTenMeters: 10,
  _kCLLocationAccuracyHundredMeters: 100,
  _kCLLocationAccuracyKilometer: 1000,
  _kCLLocationAccuracyThreeKilometers: 3000,
};

/** CLLocationDistance and CLLocationDegrees constants that switch a filter off. */
export const LocationFilters: Readonly<Record<string, number>> = {
  _kCLDistanceFilterNone: DISTANCE_FILTER_NONE,
  _kCLHeadingFilterNone: -1,
};

/** CLLocationDistanceMax and CLTimeIntervalMax. */
export const LocationLimits: Readonly<Record<string, number>> = {
  _CLLocationDistanceMax: Number.MAX_VALUE,
  _CLTimeIntervalMax: Number.MAX_VALUE,
};

const INVALID_DEGREES = -180;
/** kCLLocationCoordinate2DInvalid: a latitude and a longitude outside the globe. */
export const COORDINATE_CONSTANTS: ReadonlyMap<string, Uint8Array> = new Map([
  [
    "_kCLLocationCoordinate2DInvalid",
    new Uint8Array(new Float64Array([INVALID_DEGREES, INVALID_DEGREES]).buffer),
  ],
]);

export function installLocationManager(host: ServiceHost): void {
  host.hostClass(CLASS, "NSObject");
  const delegates = new Map<number, number>();
  host.method(CLASS, false, "init", (self) => self);
  host.method(CLASS, true, "locationServicesEnabled", () => 0);
  host.method(CLASS, false, "locationServicesEnabled", () => 0);
  host.method(CLASS, true, "authorizationStatus", () => CL_AUTHORIZATION_DENIED);
  host.method(CLASS, false, "headingAvailable", () => 0);
  for (const name of [
    "headingAvailable",
    "significantLocationChangeMonitoringAvailable",
    "regionMonitoringAvailable",
    "regionMonitoringEnabled",
    "isRangingAvailable",
    "deferredLocationUpdatesAvailable",
    "isMonitoringAvailableForClass:",
  ])
    host.method(CLASS, true, name, () => 0);
  delegateAccessors(host, CLASS, delegates);
  installProperties(host, delegates);
  installUpdates(host, delegates);
  installRegionCalls(host, delegates);
}

function installProperties(host: ServiceHost, delegates: Map<number, number>): void {
  installInstanceValues(
    host,
    CLASS,
    {
      objects: ["purpose"],
      words: {
        activityType: ACTIVITY_OTHER,
        pausesLocationUpdatesAutomatically: 1,
        headingOrientation: ORIENTATION_PORTRAIT,
      },
      doubles: {
        desiredAccuracy: ACCURACY_BEST,
        distanceFilter: DISTANCE_FILTER_NONE,
        headingFilter: HEADING_FILTER_DEGREES,
      },
    },
    (self) => {
      delegates.delete(self);
      host.destroy(self);
    },
  );
  host.method(CLASS, false, "maximumRegionMonitoringDistance", () =>
    doubleBits(NO_REGION_MONITORING),
  );
  for (const name of ["monitoredRegions", "rangedRegions"])
    host.method(CLASS, false, name, async () =>
      pointerResult(await host.send(host.classNamed("NSSet"), "set")),
    );
  for (const name of ["location", "heading"]) host.method(CLASS, false, name, () => 0);
}

/** Location and heading updates fail, since the user never grants access. */
function installUpdates(host: ServiceHost, delegates: Map<number, number>): void {
  for (const name of [
    "stopUpdatingLocation",
    "stopUpdatingHeading",
    "stopMonitoringSignificantLocationChanges",
    "requestWhenInUseAuthorization",
    "requestAlwaysAuthorization",
    "disallowDeferredLocationUpdates",
    "dismissHeadingCalibrationDisplay",
  ])
    host.method(CLASS, false, name, () => undefined);
  for (const name of [
    "startUpdatingLocation",
    "startMonitoringSignificantLocationChanges",
    "startUpdatingHeading",
  ])
    host.method(CLASS, false, name, (self) =>
      failLater(
        host,
        () => delegates.get(self) ?? 0,
        "locationManager:didFailWithError:",
        [self],
        () => host.error(LocationError.Denied, DOMAIN),
      ),
    );
  host.method(CLASS, false, "allowDeferredLocationUpdatesUntilTraveled:timeout:", (self) =>
    failLater(
      host,
      () => delegates.get(self) ?? 0,
      "locationManager:didFinishDeferredUpdatesWithError:",
      [self],
      () => host.error(LocationError.DeferredFailed, DOMAIN),
    ),
  );
}

function installRegionCalls(host: ServiceHost, delegates: Map<number, number>): void {
  for (const [name, selector, code] of [
    [
      "startMonitoringForRegion:",
      "locationManager:monitoringDidFailForRegion:withError:",
      LocationError.RegionMonitoringDenied,
    ],
    [
      "startMonitoringForRegion:desiredAccuracy:",
      "locationManager:monitoringDidFailForRegion:withError:",
      LocationError.RegionMonitoringDenied,
    ],
    [
      "requestStateForRegion:",
      "locationManager:monitoringDidFailForRegion:withError:",
      LocationError.RegionMonitoringDenied,
    ],
    [
      "startRangingBeaconsInRegion:",
      "locationManager:rangingBeaconsDidFailForRegion:withError:",
      LocationError.RangingUnavailable,
    ],
  ] as const)
    host.method(CLASS, false, name, (self, args) =>
      failLater(
        host,
        () => delegates.get(self) ?? 0,
        selector,
        [self, args(Argument.First)],
        () => host.error(code, DOMAIN),
        args(Argument.First),
      ),
    );
  for (const name of ["stopMonitoringForRegion:", "stopRangingBeaconsInRegion:"])
    host.method(CLASS, false, name, () => undefined);
}
