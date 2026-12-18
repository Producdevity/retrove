import { Argument } from "../objc/host";
import { delegateAccessors, failLater, type ServiceHost } from "./host";

export const LOCATION_ERROR_DOMAIN = "kCLErrorDomain";
const DOMAIN = LOCATION_ERROR_DOMAIN;
/** CLError codes; the user never grants location access, and no region or beacon is available. */
export const LocationError = {
  Denied: 1,
  Network: 2,
  RegionMonitoringDenied: 4,
  GeocodeCanceled: 10,
  RangingUnavailable: 16,
} as const;
const CL_AUTHORIZATION_DENIED = 2;
const CLASS = "CLLocationManager";
export const LocationSymbols: Readonly<Record<string, string>> = {
  _kCLErrorDomain: DOMAIN,
  _kCLErrorUserInfoAlternateRegionKey: "alternateRegion",
};
/** CLLocationAccuracy constants, exported as doubles in meters. */
export const LocationAccuracy: Readonly<Record<string, number>> = {
  _kCLLocationAccuracyBestForNavigation: -2,
  _kCLLocationAccuracyBest: -1,
  _kCLLocationAccuracyNearestTenMeters: 10,
  _kCLLocationAccuracyHundredMeters: 100,
  _kCLLocationAccuracyKilometer: 1000,
  _kCLLocationAccuracyThreeKilometers: 3000,
};

/** CLLocationDistance and CLLocationDegrees constants that switch a filter off. */
export const LocationFilters: Readonly<Record<string, number>> = {
  _kCLDistanceFilterNone: -1,
  _kCLHeadingFilterNone: -1,
};

/** CLLocationDistanceMax and CLTimeIntervalMax. */
export const LocationLimits: Readonly<Record<string, number>> = {
  _CLLocationDistanceMax: Number.MAX_VALUE,
  _CLTimeIntervalMax: Number.MAX_VALUE,
};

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
  for (const name of ["location", "heading"]) host.method(CLASS, false, name, () => 0);
  for (const name of [
    "setDesiredAccuracy:",
    "setDistanceFilter:",
    "setPurpose:",
    "setHeadingFilter:",
    "stopUpdatingLocation",
    "stopUpdatingHeading",
    "stopMonitoringSignificantLocationChanges",
    "requestWhenInUseAuthorization",
    "requestAlwaysAuthorization",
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
  for (const [name, selector, code] of [
    [
      "startMonitoringForRegion:",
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
      ),
    );
  for (const name of ["stopMonitoringForRegion:", "stopRangingBeaconsInRegion:"])
    host.method(CLASS, false, name, () => undefined);
  host.method(CLASS, false, "dealloc", (self) => {
    delegates.delete(self);
    host.destroy(self);
  });
}
