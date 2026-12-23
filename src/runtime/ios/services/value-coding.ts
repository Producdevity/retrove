import { doubleFromBits, floatBits, floatFromBits } from "../abi/scalars";
import {
  installObjectCoding,
  installObjectEncoding,
  type CodingHost,
  type ObjectCoding,
} from "../foundation/archives/object-coding";
import { propertyCoding } from "../foundation/archives/property-coding";

import { resolved } from "../../graphics/core-graphics/path-geometry";
import type { Segment } from "../../graphics/core-graphics/paths";

const pointer = (value: unknown): number => (typeof value === "number" ? value : 0);
const COORDINATE_WORDS = 4;
/** The two doubles of a CLLocationCoordinate2D a getter returns. */
async function coordinate(host: CodingHost, self: number, getter: string): Promise<number[]> {
  const words = await host.structure(self, getter, [], COORDINATE_WORDS);
  const [latitudeLow = 0, latitudeHigh = 0, longitudeLow = 0, longitudeHigh = 0] = words;
  return [doubleFromBits(latitudeLow, latitudeHigh), doubleFromBits(longitudeLow, longitudeHigh)];
}
const LOCATION_DOUBLES = ["altitude", "horizontalAccuracy", "verticalAccuracy", "course", "speed"];
const Coordinate = { Latitude: "latitude", Longitude: "longitude" } as const;

const location: ObjectCoding = {
  async encode(self, writer) {
    const [latitude = 0, longitude = 0] = await coordinate(writer.host, self, "coordinate");
    await writer.double(Coordinate.Latitude, latitude);
    await writer.double(Coordinate.Longitude, longitude);
    for (const name of LOCATION_DOUBLES) await writer.property(self, name, "double");
    await writer.property(self, "timestamp", "object");
  },
  async decode(self, reader) {
    const words: number[] = [];
    for (const name of [...Object.values(Coordinate), ...LOCATION_DOUBLES])
      words.push(...(await reader.words("double", name)));
    return pointer(
      await reader.host.send(
        self,
        "initWithCoordinate:altitude:horizontalAccuracy:verticalAccuracy:course:speed:timestamp:",
        [...words, await reader.object("timestamp")],
      ),
    );
  },
};
const NOTIFY = "notifyOnEntry notifyOnExit";
const circularRegion: ObjectCoding = {
  async encode(self, writer) {
    const [latitude = 0, longitude = 0] = await coordinate(writer.host, self, "center");
    await writer.double(Coordinate.Latitude, latitude);
    await writer.double(Coordinate.Longitude, longitude);
    await writer.property(self, "radius", "double");
    await notifying.encode(self, writer);
    await writer.property(self, "identifier", "object");
  },
  decode: (self, reader) => notifying.decode(self, reader),
};
const notifying = propertyCoding({ flag: NOTIFY }, async (self, reader) =>
  pointer(
    await reader.host.send(self, "initCircularRegionWithCenter:radius:identifier:", [
      ...(await reader.words("double", Coordinate.Latitude)),
      ...(await reader.words("double", Coordinate.Longitude)),
      ...(await reader.words("double", "radius")),
      await reader.object("identifier"),
    ]),
  ),
);
const beaconRegion = propertyCoding(
  { object: "major minor", flag: `${NOTIFY} notifyEntryStateOnDisplay` },
  async (self, reader) =>
    pointer(
      await reader.host.send(self, "initWithProximityUUID:identifier:", [
        await reader.object("proximityUUID"),
        await reader.object("identifier"),
      ]),
    ),
);

const RGBA_COUNT = 4;
const COLOR_KEYS = ["UIRed", "UIGreen", "UIBlue", "UIAlpha"] as const;
const ImageKey = { Data: "UIImageData", Scale: "UIScale" } as const;
const FontKey = { Name: "UIFontName", Size: "UIFontPointSize" } as const;
const Offset = { Width: "shadowOffsetWidth", Height: "shadowOffsetHeight" } as const;
const SIZE_WORDS = 2;
const shadow = propertyCoding({ object: "shadowColor", float: "shadowBlurRadius" });
const shadowCoding: ObjectCoding = {
  async encode(self, writer) {
    const [width = 0, height = 0] = await writer.host.structure(
      self,
      "shadowOffset",
      [],
      SIZE_WORDS,
    );
    await writer.float(Offset.Width, floatFromBits(width));
    await writer.float(Offset.Height, floatFromBits(height));
    await shadow.encode(self, writer);
  },
  async decode(self, reader) {
    const object = await shadow.decode(self, reader);
    const offset = [await reader.float(Offset.Width), await reader.float(Offset.Height)];
    await reader.host.send(object, "setShadowOffset:", offset.map(floatBits));
    return object;
  },
};
/** Only the mutable style has setters, so an immutable one is a copy of one. */
const paragraphValues = propertyCoding(
  {
    integer: "alignment lineBreakMode baseWritingDirection",
    float: `lineSpacing paragraphSpacing headIndent tailIndent firstLineHeadIndent
      minimumLineHeight maximumLineHeight lineHeightMultiple paragraphSpacingBefore
      hyphenationFactor defaultTabInterval`,
  },
  async (_self, { host }) =>
    pointer(
      await host.send(
        pointer(await host.send(host.classNamed("NSMutableParagraphStyle"), "alloc")),
        "init",
      ),
    ),
);
const paragraph: ObjectCoding = {
  encode: (self, writer) => paragraphValues.encode(self, writer),
  async decode(self, reader) {
    const { host } = reader;
    const mutable = await paragraphValues.decode(self, reader);
    const cls = await host.send(self, "class");
    await host.release(self);
    if (cls !== host.classNamed("NSParagraphStyle")) return mutable;
    const copy = pointer(await host.send(mutable, "copy"));
    await host.release(mutable);
    return copy;
  },
};

const CODINGS: Readonly<Record<string, ObjectCoding>> = {
  CLLocation: location,
  CLRegion: circularRegion,
  CLBeaconRegion: {
    async encode(self, writer) {
      await writer.property(self, "proximityUUID", "object");
      await writer.property(self, "identifier", "object");
      await beaconRegion.encode(self, writer);
    },
    decode: (self, reader) => beaconRegion.decode(self, reader),
  },
  GKScore: propertyCoding({
    object: "leaderboardIdentifier",
    long: "value context",
    flag: "shouldSetDefaultLeaderboard",
  }),
  GKAchievement: propertyCoding({
    object: "identifier",
    double: "percentComplete",
    flag: "showsCompletionBanner",
  }),
  UILocalNotification: propertyCoding({
    object: `fireDate timeZone repeatCalendar alertBody alertAction alertLaunchImage soundName
      userInfo`,
    integer: "repeatInterval applicationIconBadgeNumber",
    flag: "hasAction",
  }),
  NSShadow: shadowCoding,
  NSParagraphStyle: paragraph,
};

/** What the bridges know about UIKit objects that no public method gives. */
interface NativeValues {
  rgba(color: number): readonly number[];
  png(image: number): Promise<Uint8Array | undefined>;
  segments(path: number): readonly Segment[];
}
/** NSCoding for the values of the frameworks above Foundation that apps save. */
export function installValueCoding(host: CodingHost, native: NativeValues): void {
  for (const [name, coding] of Object.entries(CODINGS)) installObjectCoding(host, name, coding);
  installObjectCoding(host, "UIBezierPath", bezierPath(native));
  // The nib reader decodes these; an app that archives one gets the same keys.
  installObjectEncoding(host, "UIColor", async (self, writer) => {
    const channels = native.rgba(self);
    for (const [index, key] of COLOR_KEYS.entries()) await writer.float(key, channels[index] ?? 0);
    await writer.integer("UIColorComponentCount", RGBA_COUNT);
  });
  installObjectEncoding(host, "UIFont", async (self, writer) => {
    await writer.property(self, "fontName", "object", FontKey.Name);
    await writer.property(self, "pointSize", "float", FontKey.Size);
  });
  installObjectEncoding(host, "UIImage", async (self, writer) => {
    const bytes = await native.png(self);
    if (bytes) await writer.plain(ImageKey.Data, bytes);
    await writer.property(self, "scale", "float", ImageKey.Scale);
  });
}

const SEGMENTS = "UIBezierPathSegments";
const DRAWING: Readonly<Record<string, string>> = {
  move: "moveToPoint:",
  line: "addLineToPoint:",
  quad: "addQuadCurveToPoint:controlPoint:",
  curve: "addCurveToPoint:controlPoint1:controlPoint2:",
  close: "closePath",
};
/** A segment as its drawing call: the name, then the coordinates in the order the call takes. */
function drawingCall(segment: Segment): (string | number)[] {
  switch (segment.op) {
    case "quad":
      return [segment.op, ...segment.to, ...segment.control];
    case "curve":
      return [segment.op, ...segment.to, ...segment.first, ...segment.second];
    case "close":
      return [segment.op];
    default:
      return [segment.op, ...segment.to];
  }
}
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const strokes = propertyCoding({
  integer: "lineCapStyle lineJoinStyle",
  float: "lineWidth miterLimit flatness",
  flag: "usesEvenOddFillRule",
});
const bezierPath = (native: NativeValues): ObjectCoding => ({
  async encode(self, writer) {
    const path = pointer(await writer.host.send(self, "CGPath"));
    await writer.plain(SEGMENTS, resolved(native.segments(path)).map(drawingCall));
    await strokes.encode(self, writer);
  },
  async decode(self, reader) {
    const object = await strokes.decode(self, reader);
    for (const call of list(await reader.plain(SEGMENTS))) {
      const [name, ...values] = list(call);
      const selector = DRAWING[String(name)];
      if (selector)
        await reader.host.send(
          object,
          selector,
          values.map((value) => floatBits(Number(value))),
        );
    }
    return object;
  },
});
