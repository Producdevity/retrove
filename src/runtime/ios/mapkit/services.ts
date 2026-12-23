import { doubleBits, floatBits } from "../abi/scalars";
import { emptyGetters } from "../frameworks/helpers";
import { Argument, type GuestArguments } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { requiredGate } from "../objc/runtime-types";
import { delegateAccessors, failLater, holdCopy, replyLater } from "../services/host";
import { floatsMethod, pointArgument } from "../spritekit/host";
import type { Point } from "../uikit/touch/view-data";
import { MAP_ERROR_DOMAIN, MapError } from "./constants";
import { forgetDestroyed, type MapHost } from "./host";
import type { Coordinate, MapRect, Region } from "./projection";
import { WORLD_RECT, regionForRect } from "./projection";
import {
  coordinateAt,
  coordinateDoubles,
  doublesMethod,
  rectAt,
  rectDoubles,
  regionAt,
  regionDoubles,
} from "./values";

const DIRECTIONS = "MKDirections";
const DIRECTIONS_REQUEST = "MKDirectionsRequest";
const SEARCH = "MKLocalSearch";
const SEARCH_REQUEST = "MKLocalSearchRequest";
const SNAPSHOTTER = "MKMapSnapshotter";
const SNAPSHOT = "MKMapSnapshot";
const SNAPSHOT_OPTIONS = "MKMapSnapshotOptions";
const GEOCODER = "MKReverseGeocoder";
/** MKDirectionsTransportTypeAny. */
const ANY_TRANSPORT = 0x0fff_ffff;
const DEFAULT_SNAPSHOT_SIDE = 256;

/** The parts of MapKit that ask Apple's servers: requests hold their values, and none succeeds. */
export function installMapServices(host: MapHost): void {
  installDirections(host);
  installSearch(host);
  installSnapshots(host);
  installReverseGeocoder(host);
}

const failure = (host: MapHost): number => host.error(MapError.ServerFailure, MAP_ERROR_DOMAIN);

/** Methods that report through their block, on the next turn, that the server is out of reach. */
function installRequests(
  host: MapHost,
  className: string,
  selectors: readonly string[],
  busyGetter: string,
): void {
  const busy = new Map<number, number>();
  forgetDestroyed(host, busy);
  host.method(className, false, busyGetter, (self) => Number((busy.get(self) ?? 0) > 0));
  host.method(className, false, "cancel", () => undefined);
  for (const selector of selectors)
    host.method(className, false, selector, async (self, args) => {
      if (!args(Argument.First)) return;
      busy.set(self, (busy.get(self) ?? 0) + 1);
      await replyLater(host, args(Argument.First), () => {
        busy.set(self, (busy.get(self) ?? 1) - 1);
        return [0, failure(host)];
      });
    });
}
function requestInitializer(host: MapHost, className: string, selector: string): void {
  const values = installInstanceValues(host, className, {});
  host.method(className, false, selector, async (self, args) => {
    await values.hold(self, "request", args(Argument.First));
    return self;
  });
}

function installDirections(host: MapHost): void {
  host.hostClass(DIRECTIONS_REQUEST, "NSObject");
  installInstanceValues(host, DIRECTIONS_REQUEST, {
    objects: ["source", "destination", "departureDate", "arrivalDate"],
    words: { transportType: ANY_TRANSPORT, requestsAlternateRoutes: 0 },
  });
  host.method(DIRECTIONS_REQUEST, true, "isDirectionsRequestURL:", () => 0);
  host.method(DIRECTIONS_REQUEST, false, "initWithContentsOfURL:", async (self) => {
    await host.release(self);
    return 0;
  });
  host.hostClass(DIRECTIONS, "NSObject");
  requestInitializer(host, DIRECTIONS, "initWithRequest:");
  installRequests(
    host,
    DIRECTIONS,
    ["calculateDirectionsWithCompletionHandler:", "calculateETAWithCompletionHandler:"],
    "isCalculating",
  );
  const results: readonly (readonly [string, objects: string, doubles: readonly string[]])[] = [
    ["MKDirectionsResponse", "source destination routes", []],
    ["MKETAResponse", "source destination", ["expectedTravelTime"]],
    [
      "MKRoute",
      "name advisoryNotices polyline steps transportType",
      ["distance", "expectedTravelTime"],
    ],
    ["MKRouteStep", "instructions notice polyline transportType", ["distance"]],
  ];
  for (const [name, objects, doubles] of results) {
    host.hostClass(name, "NSObject");
    emptyGetters(host, name, objects);
    for (const getter of doubles) host.method(name, false, getter, () => doubleBits(0));
  }
}

function installSearch(host: MapHost): void {
  const regions = new Map<number, Region>();
  forgetDestroyed(host, regions);
  const nowhere = regionDoubles({
    center: { latitude: 0, longitude: 0 },
    latitudeDelta: 0,
    longitudeDelta: 0,
  });
  host.hostClass(SEARCH_REQUEST, "NSObject");
  const values = installInstanceValues(host, SEARCH_REQUEST, {});
  host.method(SEARCH_REQUEST, false, "init", (self) => self);
  host.method(SEARCH_REQUEST, false, "naturalLanguageQuery", (self) => values.get(self, "query"));
  host.method(SEARCH_REQUEST, false, "setNaturalLanguageQuery:", (self, args) =>
    holdCopy(host, values, self, "query", args(Argument.First)),
  );
  doublesMethod(host, SEARCH_REQUEST, "region", (self) => {
    const region = regions.get(self);
    return region ? regionDoubles(region) : nowhere;
  });
  host.method(SEARCH_REQUEST, false, "setRegion:", (self, args) => {
    regions.set(self, regionAt(args));
  });
  host.hostClass(SEARCH, "NSObject");
  requestInitializer(host, SEARCH, "initWithRequest:");
  installRequests(host, SEARCH, ["startWithCompletionHandler:"], "isSearching");
  host.hostClass("MKLocalSearchResponse", "NSObject");
  emptyGetters(host, "MKLocalSearchResponse", "mapItems");
  doublesMethod(host, "MKLocalSearchResponse", "boundingRegion", () => nowhere);
}

function installSnapshots(host: MapHost): void {
  host.hostClass(SNAPSHOT_OPTIONS, "NSObject");
  installInstanceValues(host, SNAPSHOT_OPTIONS, {
    objects: ["camera"],
    words: { mapType: 0, showsPointsOfInterest: 1, showsBuildings: 1 },
  });
  const sizes = new Map<number, Point>(),
    rects = new Map<number, MapRect>(),
    regions = new Map<number, Region>(),
    scales = new Map<number, number>();
  for (const states of [sizes, rects, regions, scales]) forgetDestroyed(host, states);
  floatsMethod(
    host,
    SNAPSHOT_OPTIONS,
    false,
    "size",
    (self) => sizes.get(self) ?? [DEFAULT_SNAPSHOT_SIDE, DEFAULT_SNAPSHOT_SIDE],
  );
  host.method(SNAPSHOT_OPTIONS, false, "setSize:", (self, args) => {
    sizes.set(self, pointArgument(args));
  });
  host.method(
    SNAPSHOT_OPTIONS,
    false,
    "scale",
    (self) => scales.get(self) ?? floatBits(host.core.late.input().screenScale),
  );
  host.method(SNAPSHOT_OPTIONS, false, "setScale:", (self, args) => {
    scales.set(self, args(Argument.First));
  });
  doublesMethod(host, SNAPSHOT_OPTIONS, "mapRect", (self) =>
    rectDoubles(rects.get(self) ?? WORLD_RECT),
  );
  host.method(SNAPSHOT_OPTIONS, false, "setMapRect:", (self, args) => {
    rects.set(self, rectAt(args));
  });
  doublesMethod(host, SNAPSHOT_OPTIONS, "region", (self) =>
    regionDoubles(regions.get(self) ?? regionForRect(WORLD_RECT)),
  );
  host.method(SNAPSHOT_OPTIONS, false, "setRegion:", (self, args) => {
    regions.set(self, regionAt(args));
  });
  host.hostClass(SNAPSHOT, "NSObject");
  emptyGetters(host, SNAPSHOT, "image");
  floatsMethod(host, SNAPSHOT, false, "pointForCoordinate:", () => [0, 0]);
  host.hostClass(SNAPSHOTTER, "NSObject");
  requestInitializer(host, SNAPSHOTTER, "initWithOptions:");
  installRequests(host, SNAPSHOTTER, ["startWithCompletionHandler:"], "isLoading");
  let reply = 0;
  host.method(SNAPSHOTTER, false, "startWithQueue:completionHandler:", async (_self, args) => {
    const block = args(Argument.Second);
    if (!block) return;
    reply ||= requiredGate(host.core.options.hostGate)(
      { name: "MKMapSnapshotter reply", library: "MapKit" },
      (a) => answer(host, a),
    );
    const copy = await host.copyBlock(block);
    host.core.late.dispatch().enqueueFunction(args(Argument.First), reply, [copy]);
  });
}
async function answer(host: MapHost, args: GuestArguments): Promise<number> {
  const block = args(Argument.First);
  try {
    await host.callBlock(block, [0, failure(host)]);
  } finally {
    await host.releaseBlock(block);
  }
  return 0;
}

function installReverseGeocoder(host: MapHost): void {
  host.hostClass(GEOCODER, "NSObject");
  const delegates = new Map<number, number>(),
    coordinates = new Map<number, Coordinate>(),
    querying = new Map<number, boolean>();
  for (const states of [delegates, coordinates, querying]) forgetDestroyed(host, states);
  delegateAccessors(host, GEOCODER, delegates);
  host.method(GEOCODER, false, "initWithCoordinate:", (self, args) => {
    coordinates.set(self, coordinateAt(args));
    return self;
  });
  doublesMethod(host, GEOCODER, "coordinate", (self) =>
    coordinateDoubles(coordinates.get(self) ?? { latitude: 0, longitude: 0 }),
  );
  host.method(GEOCODER, false, "placemark", () => 0);
  host.method(GEOCODER, false, "isQuerying", (self) => Number(querying.get(self) ?? false));
  host.method(GEOCODER, false, "cancel", (self) => {
    querying.set(self, false);
  });
  host.method(GEOCODER, false, "start", (self) => {
    if (querying.get(self)) return;
    querying.set(self, true);
    const listener = (): number => {
      const listening = querying.get(self) ?? false;
      querying.set(self, false);
      return listening ? (delegates.get(self) ?? 0) : 0;
    };
    failLater(host, listener, "reverseGeocoder:didFailWithError:", [self], () => failure(host));
  });
}
