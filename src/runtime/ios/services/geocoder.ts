import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { LOCATION_ERROR_DOMAIN, LocationError } from "./core-location";
import type { ServiceHost } from "./host";

const PLACEMARK = "CLPlacemark";
const GEOCODER = "CLGeocoder";
const PLACEMARK_OBJECTS = [
  "location",
  "region",
  "addressDictionary",
  "name",
  "thoroughfare",
  "subThoroughfare",
  "locality",
  "subLocality",
  "administrativeArea",
  "subAdministrativeArea",
  "postalCode",
  "ISOcountryCode",
  "country",
  "inlandWater",
  "ocean",
  "areasOfInterest",
] as const;
/** Selectors of the geocoding calls and where their completion handler sits in the arguments. */
const GEOCODE_CALLS: Readonly<Record<string, number>> = {
  "geocodeAddressDictionary:completionHandler:": Argument.Second,
  "geocodeAddressString:completionHandler:": Argument.Second,
  "geocodeAddressString:inRegion:completionHandler:": Argument.Third,
  "reverseGeocodeLocation:completionHandler:": Argument.Second,
};

/** A request that has not reported yet; cancelling it changes the error it reports. */
interface Request {
  code: number;
}

/** Placemarks as data, and a geocoder that cannot reach any geocoding service. */
export function installGeocoding(host: ServiceHost): void {
  host.hostClass(PLACEMARK, "NSObject");
  const placemarks = installInstanceValues(host, PLACEMARK, { objects: PLACEMARK_OBJECTS });
  host.method(PLACEMARK, false, "initWithPlacemark:", async (self, args) => {
    const source = args(Argument.First);
    for (const name of PLACEMARK_OBJECTS)
      if (source) await placemarks.hold(self, name, placemarks.get(source, name));
    return self;
  });
  host.hostClass(GEOCODER, "NSObject");
  const pending = new Map<number, Set<Request>>();
  const requests = (self: number): Set<Request> => {
    const found = pending.get(self) ?? new Set<Request>();
    pending.set(self, found);
    return found;
  };
  host.method(GEOCODER, false, "init", (self) => self);
  host.method(GEOCODER, false, "isGeocoding", (self) => Number(requests(self).size > 0));
  host.method(GEOCODER, false, "cancelGeocode", (self) => {
    for (const request of requests(self)) request.code = LocationError.GeocodeCanceled;
  });
  for (const [selector, handler] of Object.entries(GEOCODE_CALLS))
    host.method(GEOCODER, false, selector, async (self, args) => {
      const block = args(handler);
      if (!block) return;
      const request: Request = { code: LocationError.Network };
      requests(self).add(request);
      const copy = await host.copyBlock(block);
      host.later(async () => {
        pending.get(self)?.delete(request);
        try {
          await host.callBlock(copy, [0, host.error(request.code, LOCATION_ERROR_DOMAIN)]);
        } finally {
          await host.releaseBlock(copy);
        }
      });
    });
  host.method(GEOCODER, false, "dealloc", (self) => {
    pending.delete(self);
    host.destroy(self);
  });
}
