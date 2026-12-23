import { selfNamed, type FrameworkExports, type FrameworkHost } from "../frameworks/framework";
import { installBoxedValues } from "./boxed-values";
import { installCamera } from "./camera";
import { MAP_ERROR_DOMAIN } from "./constants";
import { installDistanceFormatter } from "./distance-formatter";
import { mapData, mapFunctions } from "./functions";
import { mapHost } from "./host";
import { installItems, LaunchOption } from "./items";
import { MapViews } from "./map-view";
import { installPathRenderers } from "./path-rendering";
import { installMapServices } from "./services";
import { installShapes } from "./shapes";
import { installTiles } from "./tile-overlay";
import { installTrackingButton } from "./tracking-button";

/** MapKit without Apple's servers: maps are empty, and what apps put on them works. */
export function install(framework: FrameworkHost): FrameworkExports {
  const host = mapHost(framework),
    { memory } = framework.core;
  installBoxedValues(host);
  const shapes = installShapes(host);
  const { renderings, calloutInfoNotification } = new MapViews(host, installCamera(host));
  installPathRenderers(host, renderings, shapes);
  installTiles(host, renderings);
  installItems(host);
  installMapServices(host);
  installDistanceFormatter(host);
  installTrackingButton(host);
  return {
    functions: mapFunctions(memory.write),
    data: mapData(memory),
    strings: new Map(
      selfNamed(
        [MAP_ERROR_DOMAIN, calloutInfoNotification, ...Object.values(LaunchOption)].join(" "),
      ),
    ),
  };
}
