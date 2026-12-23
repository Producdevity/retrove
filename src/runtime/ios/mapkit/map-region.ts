import { floatFromBits } from "../abi/scalars";
import { Argument, type GuestArguments } from "../objc/host";
import { floatsMethod, pointArgument } from "../spritekit/host";
import type { Point } from "../uikit/touch/view-data";
import type { Cameras } from "./camera";
import { HALF, MapClass } from "./constants";
import { floatWords, type MapHost } from "./host";
import { bounding } from "./map-rect";
import type { Maps, MapState } from "./map-state";
import {
  coordinate,
  mapPoint,
  rectForRegion,
  regionForRect,
  validCoordinate,
  validRegion,
  type Coordinate,
  type MapRect,
  type Region,
} from "./projection";
import type { RegionControl } from "./region-control";
import {
  coordinateAt,
  coordinateDoubles,
  doublesMethod,
  rectAt,
  rectDoubles,
  regionAt,
  regionDoubles,
  Words,
} from "./values";
import { Viewport, type Insets } from "./viewport";

const { View: MAP } = MapClass;
/** The view of convertRect:toRegionFromView:, after the four floats of the rectangle. */
const RECT_VIEW = 4;
const POINT_VIEW = 2;
const INSET_WORDS = 4;
const POINT_FLOATS = 2;

const insetsAt = (args: GuestArguments, first: number): Insets => {
  const at = (index: number): number => floatFromBits(args(first + index));
  const [top, left, bottom, right] = [at(0), at(1), at(1 + 1), at(INSET_WORDS - 1)];
  return [top, left, bottom, right];
};

export function installRegions(
  host: MapHost,
  maps: Maps,
  control: RegionControl,
  cameras: Cameras,
): void {
  installRegionProperties(host, maps, control);
  installCameraProperty(host, maps, control, cameras);
  installFitting(host, maps);
  installConversions(host, maps);
}

const checkedCenter = (host: MapHost, center: Coordinate): Coordinate => {
  if (!validCoordinate(center))
    host.invalid(`Invalid Coordinate ${center.latitude}, ${center.longitude}`);
  return center;
};
const checkedRegion = (host: MapHost, region: Region): MapRect => {
  if (!validRegion(region)) {
    const { center, latitudeDelta, longitudeDelta } = region;
    host.invalid(
      `Invalid Region <center:${center.latitude}, ${center.longitude} span:${latitudeDelta}, ${longitudeDelta}>`,
    );
  }
  return rectForRegion(region);
};

function installRegionProperties(host: MapHost, maps: Maps, control: RegionControl): void {
  const setter = (
    selector: string,
    words: number,
    change: (state: MapState, args: GuestArguments, animated: boolean) => Promise<void>,
  ): void => {
    host.method(MAP, false, `${selector}:`, async (self, args) =>
      change(await maps.measured(self), args, false),
    );
    host.method(MAP, false, `${selector}:animated:`, async (self, args) =>
      change(await maps.measured(self), args, Boolean(args(words))),
    );
  };
  doublesMethod(host, MAP, "region", async (self) =>
    regionDoubles(regionForRect((await maps.measured(self)).viewport.rect)),
  );
  setter("setRegion", Words.Region, (state, args, animated) =>
    control.show(state, checkedRegion(host, regionAt(args)), animated),
  );
  doublesMethod(host, MAP, "centerCoordinate", async (self) =>
    coordinateDoubles(coordinate((await maps.measured(self)).viewport.center)),
  );
  setter("setCenterCoordinate", Words.Coordinate, (state, args, animated) => {
    const center = mapPoint(checkedCenter(host, coordinateAt(args)));
    return control.set(state, state.viewport.with({ center }), animated);
  });
  doublesMethod(host, MAP, "visibleMapRect", async (self) =>
    rectDoubles((await maps.measured(self)).viewport.rect),
  );
  setter("setVisibleMapRect", Words.Rect, (state, args, animated) =>
    control.show(state, rectAt(args), animated),
  );
  host.method(MAP, false, "setVisibleMapRect:edgePadding:animated:", async (self, args) =>
    control.show(
      await maps.measured(self),
      rectAt(args),
      Boolean(args(Words.Rect + INSET_WORDS)),
      insetsAt(args, Words.Rect),
    ),
  );
}

function installCameraProperty(
  host: MapHost,
  maps: Maps,
  control: RegionControl,
  cameras: Cameras,
): void {
  host.method(MAP, false, "camera", async (self) => {
    const { viewport } = await maps.measured(self);
    return cameras.of(viewport, coordinate(viewport.center));
  });
  const set = async (self: number, camera: number, animated: boolean): Promise<void> => {
    if (!camera) host.invalid("The camera of a map cannot be nil");
    const state = await maps.measured(self),
      { center, altitude, heading } = await cameras.read(camera);
    const target = state.viewport.with({
      center: mapPoint(checkedCenter(host, center)),
      scale: state.viewport.scaleAt(altitude, center.latitude),
      heading,
    });
    await control.set(state, target, animated);
  };
  host.method(MAP, false, "setCamera:", (self, args) => set(self, args(Argument.First), false));
  host.method(MAP, false, "setCamera:animated:", (self, args) =>
    set(self, args(Argument.First), Boolean(args(Argument.Second))),
  );
}

function installFitting(host: MapHost, maps: Maps): void {
  const fitted = async (self: number, rect: MapRect, insets?: Insets): Promise<MapRect> => {
    const { width, height } = (await maps.measured(self)).viewport;
    return Viewport.fitting([width, height], rect, insets).rect;
  };
  doublesMethod(host, MAP, "regionThatFits:", async (self, args) =>
    regionDoubles(regionForRect(await fitted(self, checkedRegion(host, regionAt(args))))),
  );
  doublesMethod(host, MAP, "mapRectThatFits:", async (self, args) =>
    rectDoubles(await fitted(self, rectAt(args))),
  );
  doublesMethod(host, MAP, "mapRectThatFits:edgePadding:", async (self, args) =>
    rectDoubles(await fitted(self, rectAt(args), insetsAt(args, Words.Rect))),
  );
}

function installConversions(host: MapHost, maps: Maps): void {
  /** Between the map's coordinates and those of a view, or of the window for nil. */
  const converted = async (
    self: number,
    selector: string,
    point: Readonly<Point>,
    view: number,
  ): Promise<Point> =>
    view === self ? [...point] : host.point(self, selector, [...floatWords(...point), view]);
  const toView = (self: number, point: Readonly<Point>, view: number) =>
    converted(self, "convertPoint:toView:", point, view);
  const fromView = (self: number, point: Readonly<Point>, view: number) =>
    converted(self, "convertPoint:fromView:", point, view);
  floatsMethod(host, MAP, false, "convertCoordinate:toPointToView:", async (self, args) => {
    const { viewport } = await maps.measured(self);
    return toView(self, viewport.toView(mapPoint(coordinateAt(args))), args(Words.Coordinate));
  });
  doublesMethod(host, MAP, "convertPoint:toCoordinateFromView:", async (self, args) => {
    const { viewport } = await maps.measured(self);
    const point = await fromView(self, pointArgument(args), args(POINT_VIEW));
    return coordinateDoubles(coordinate(viewport.toMap(point)));
  });
  floatsMethod(host, MAP, false, "convertRegion:toRectToView:", async (self, args) => {
    const { viewport } = await maps.measured(self),
      view = args(Words.Region);
    const { x, y, width, height } = rectForRegion(regionAt(args));
    const [centerX, centerY] = viewport.toView({ x: x + width * HALF, y: y + height * HALF });
    const [across, down] = [width * viewport.scale * HALF, height * viewport.scale * HALF];
    const [left, top] = await toView(self, [centerX - across, centerY - down], view);
    const [right, bottom] = await toView(self, [centerX + across, centerY + down], view);
    return [left, top, right - left, bottom - top];
  });
  doublesMethod(host, MAP, "convertRect:toRegionFromView:", async (self, args) => {
    const { viewport } = await maps.measured(self),
      view = args(RECT_VIEW);
    const [x, y] = pointArgument(args),
      [width, height] = pointArgument(args, POINT_FLOATS);
    const corners: Point[] = [
      [x, y],
      [x + width, y],
      [x, y + height],
      [x + width, y + height],
    ];
    const points = [];
    for (const corner of corners) points.push(viewport.toMap(await fromView(self, corner, view)));
    return regionDoubles(regionForRect(bounding(points)));
  });
}
