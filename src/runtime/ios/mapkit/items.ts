import { Argument } from "../objc/host";
import { installInstanceValues, type InstanceValues } from "../objc/instance-values";
import { holdCopy } from "../services/host";
import { MapClass, MapType } from "./constants";
import { forgetDestroyed, type MapHost } from "./host";
import type { Coordinate } from "./projection";
import { argumentWords, coordinateAt, coordinateDoubles, doublesMethod, Words } from "./values";

const { Placemark: PLACEMARK, Item: ITEM } = MapClass;
const CURRENT_LOCATION = "Current Location";
const PAIR = 2;
/** CLPlacemark's properties, and the keys of an address dictionary that have them. */
const ADDRESS: readonly (readonly [key: string, setter: string])[] = [
  ["Name", "setName:"],
  ["Thoroughfare", "setThoroughfare:"],
  ["SubThoroughfare", "setSubThoroughfare:"],
  ["City", "setLocality:"],
  ["SubLocality", "setSubLocality:"],
  ["State", "setAdministrativeArea:"],
  ["SubAdministrativeArea", "setSubAdministrativeArea:"],
  ["ZIP", "setPostalCode:"],
  ["CountryCode", "setISOcountryCode:"],
  ["Country", "setCountry:"],
];
const TITLE_KEYS = ["Street", "City", "State", "ZIP", "Country"];

/** The keys of the dictionary openInMapsWithLaunchOptions: takes. */
export const LaunchOption = {
  DirectionsMode: "MKLaunchOptionsDirectionsModeKey",
  Driving: "MKLaunchOptionsDirectionsModeDriving",
  Walking: "MKLaunchOptionsDirectionsModeWalking",
  MapType: "MKLaunchOptionsMapTypeKey",
  ShowsTraffic: "MKLaunchOptionsShowsTrafficKey",
  MapCenter: "MKLaunchOptionsMapCenterKey",
  MapSpan: "MKLaunchOptionsMapSpanKey",
  Camera: "MKLaunchOptionsCameraKey",
} as const;
const MAPS_ADDRESS = "http://maps.apple.com/";
const TYPE_LETTERS = new Map<number, string>([
  [MapType.Standard, "m"],
  [MapType.Satellite, "k"],
  [MapType.Hybrid, "h"],
]);

export function installItems(host: MapHost): void {
  installPlacemark(host);
  installMapItem(host);
}

const entryOf = (host: MapHost, dictionary: number, key: string): Promise<number> =>
  dictionary ? host.object(dictionary, "objectForKey:", [host.string(key)]) : Promise.resolve(0);

function installPlacemark(host: MapHost): void {
  host.hostClass(PLACEMARK, "CLPlacemark");
  const coordinates = new Map<number, Coordinate>();
  forgetDestroyed(host, coordinates);
  host.method(PLACEMARK, false, "initWithCoordinate:addressDictionary:", async (self, args) => {
    const coordinate = coordinateAt(args),
      address = args(Words.Coordinate);
    coordinates.set(self, coordinate);
    const location = await host.make(
      "CLLocation",
      "initWithLatitude:longitude:",
      argumentWords(coordinateDoubles(coordinate)),
    );
    await host.send(self, "setLocation:", [location]);
    await host.release(location);
    if (!address) return self;
    const copy = await host.object(address, "copy");
    await host.send(self, "setAddressDictionary:", [copy]);
    await host.release(copy);
    for (const [key, setter] of ADDRESS) {
      const value = await entryOf(host, address, key);
      if (value) await host.send(self, setter, [value]);
    }
    return self;
  });
  doublesMethod(host, PLACEMARK, "coordinate", async (self) => {
    const known = coordinates.get(self);
    if (known) return coordinateDoubles(known);
    const location = await host.object(self, "location");
    return location ? host.doubles(location, "coordinate", [], PAIR) : [0, 0];
  });
  host.method(PLACEMARK, false, "countryCode", (self) => host.object(self, "ISOcountryCode"));
  host.method(PLACEMARK, false, "title", async (self) => {
    const address = await host.object(self, "addressDictionary"),
      formatted = host.items(await entryOf(host, address, "FormattedAddressLines"));
    const lines = formatted.map((line) => host.text(line));
    if (!lines.length)
      for (const key of TITLE_KEYS) {
        const value = await entryOf(host, address, key);
        if (value) lines.push(host.text(value));
      }
    return lines.length ? host.string(lines.join(", ")) : 0;
  });
  host.method(PLACEMARK, false, "subtitle", () => 0);
}

function installMapItem(host: MapHost): void {
  host.hostClass(ITEM, "NSObject");
  const values = installInstanceValues(host, ITEM, { objects: ["url"] });
  for (const name of ["name", "phoneNumber"]) {
    host.method(ITEM, false, name, (self) => values.get(self, name));
    host.method(ITEM, false, name === "name" ? "setName:" : "setPhoneNumber:", (self, args) =>
      holdCopy(host, values, self, name, args(Argument.First)),
    );
  }
  host.method(ITEM, false, "placemark", (self) => values.get(self, "placemark"));
  host.method(ITEM, false, "isCurrentLocation", (self) => values.get(self, "current"));
  host.method(ITEM, false, "initWithPlacemark:", async (self, args) => {
    const placemark = args(Argument.First);
    await values.hold(self, "placemark", placemark);
    if (placemark) await values.hold(self, "name", await host.object(placemark, "name"));
    return self;
  });
  host.method(ITEM, true, "mapItemForCurrentLocation", async (self) => {
    const item = host.alloc(self);
    values.set(item, "current", 1);
    await values.hold(item, "name", host.string(CURRENT_LOCATION));
    return host.autorelease(item);
  });
  host.method(ITEM, false, "openInMapsWithLaunchOptions:", (self, args) =>
    openMaps(host, values, [self], args(Argument.First)),
  );
  host.method(ITEM, true, "openMapsWithItems:launchOptions:", (_self, args) =>
    openMaps(host, values, host.items(args(Argument.First)), args(Argument.Second)),
  );
}

const pair = (values: readonly number[]): string => values.join(",");

/** Opens Apple's map link for the items in the browser, as Maps itself does not exist here. */
async function openMaps(
  host: MapHost,
  values: InstanceValues,
  items: readonly number[],
  options: number,
): Promise<number> {
  const query = new URLSearchParams();
  const place = async (item: number): Promise<string> => {
    const placemark = values.get(item, "placemark");
    if (!placemark) return CURRENT_LOCATION;
    return pair(await host.doubles(placemark, "coordinate", [], PAIR));
  };
  const mode = await entryOf(host, options, LaunchOption.DirectionsMode);
  const [first, second] = items;
  if (mode && first) {
    query.set("saddr", second ? await place(first) : CURRENT_LOCATION);
    query.set("daddr", await place(second ?? first));
    query.set("dirflg", host.text(mode) === LaunchOption.Walking ? "w" : "d");
  } else if (first) {
    const name = values.get(first, "name");
    query.set("q", name ? host.text(name) : await place(first));
    if (values.get(first, "placemark")) query.set("ll", await place(first));
  }
  const type = await entryOf(host, options, LaunchOption.MapType);
  if (type) query.set("t", TYPE_LETTERS.get(await host.object(type, "integerValue")) ?? "m");
  for (const [key, name, selector] of [
    [LaunchOption.MapCenter, "sll", "MKCoordinateValue"],
    [LaunchOption.MapSpan, "sspn", "MKCoordinateSpanValue"],
  ] as const) {
    const value = await entryOf(host, options, key);
    if (value) query.set(name, pair(await host.doubles(value, selector, [], PAIR)));
  }
  const url = await host.create("NSURL", "URLWithString:", [
    host.string(`${MAPS_ADDRESS}?${query.toString()}`),
  ]);
  const application = await host.create("UIApplication", "sharedApplication");
  return host.object(application, "openURL:", [url]);
}
