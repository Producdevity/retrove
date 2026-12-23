import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { Tracking } from "./constants";
import { floatWords, type MapHost } from "./host";

const BUTTON = "MKUserTrackingBarButtonItem";
const ITEM = "UIBarButtonItem";
const TAPPED = "_mapTrackingTapped:";
/** The image is 22 points wide, with two pixels to a point. */
const PIXELS = 44;
const SCALE = 2;
const CHANNELS = 4;
const OPAQUE = 255;
/** Samples along each side of a pixel, for smooth edges. */
const SAMPLES = 4;
/** The location arrow, in pixels. */
const ARROW = [
  { x: 38, y: 6 },
  { x: 24, y: 38 },
  { x: 22, y: 22 },
  { x: 6, y: 20 },
];

function insideArrow(x: number, y: number): boolean {
  let inside = false;
  ARROW.forEach((from, index) => {
    const to = ARROW[(index + 1) % ARROW.length] ?? from;
    const crosses = from.y > y !== to.y > y;
    if (crosses && x < ((to.x - from.x) * (y - from.y)) / (to.y - from.y) + from.x)
      inside = !inside;
  });
  return inside;
}
/** The arrow as the alpha of black pixels, which a bar draws in its tint. */
function arrowPixels(): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(PIXELS * PIXELS * CHANNELS);
  for (let index = 0; index < PIXELS * PIXELS; index++) {
    let hits = 0;
    for (let sample = 0; sample < SAMPLES * SAMPLES; sample++) {
      const x = (index % PIXELS) + (sample % SAMPLES) / SAMPLES,
        y = Math.floor(index / PIXELS) + Math.floor(sample / SAMPLES) / SAMPLES;
      if (insideArrow(x, y)) hits++;
    }
    pixels[index * CHANNELS + CHANNELS - 1] = (OPAQUE * hits) / (SAMPLES * SAMPLES);
  }
  return pixels;
}

/** The bar button that has a map follow the user; it asks the map, which says when it cannot. */
export function installTrackingButton(host: MapHost): void {
  host.hostClass(BUTTON, ITEM);
  const values = installInstanceValues(host, BUTTON, { objects: ["mapView"] }, (self) =>
    host.deallocAs(ITEM, self),
  );
  host.method(BUTTON, false, "initWithMapView:", async (self, args) => {
    const item = await host.object(self, "init");
    await values.hold(item, "mapView", args(Argument.First));
    const graphics = host.graphics();
    if (graphics) {
      const picture = graphics.createImage(PIXELS, PIXELS, arrowPixels());
      await host.send(item, "setImage:", [
        await host.create("UIImage", "imageWithCGImage:scale:orientation:", [
          picture,
          ...floatWords(SCALE),
          0,
        ]),
      ]);
      await graphics.release(picture);
    }
    await host.send(item, "setTarget:", [item]);
    await host.send(item, "setAction:", [host.selector(TAPPED)]);
    return item;
  });
  host.method(BUTTON, false, TAPPED, async (self) => {
    const map = values.get(self, "mapView");
    if (!map) return;
    const mode = await host.object(map, "userTrackingMode");
    await host.send(map, "setUserTrackingMode:animated:", [
      mode === Tracking.None ? Tracking.Follow : Tracking.None,
      1,
    ]);
  });
}
