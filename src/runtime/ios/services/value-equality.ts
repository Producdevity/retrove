import { doubleHash, integerHash } from "../foundation/content-hash";
import {
  resultWords,
  type CodingHost,
  type PropertyKind,
} from "../foundation/archives/object-coding";
import { Argument, type HostResult } from "../objc/host";

type Fields = Partial<Readonly<Record<PropertyKind, string>>>;
/** The getters whose results decide whether two objects of a class are equal. */
const FIELDS: Readonly<Record<string, Fields>> = {
  NSURL: { object: "baseURL relativeString" },
  NSURLRequest: {
    object: "URL mainDocumentURL HTTPMethod allHTTPHeaderFields HTTPBody",
    integer: "cachePolicy",
    double: "timeoutInterval",
  },
  NSError: { object: "domain userInfo", integer: "code" },
  NSNotification: { object: "name object userInfo" },
  NSSortDescriptor: { object: "key", flag: "ascending", integer: "selector" },
  NSRegularExpression: { object: "pattern", integer: "options" },
  NSLocale: { object: "localeIdentifier" },
  NSTimeZone: { object: "name" },
  NSCharacterSet: { object: "bitmapRepresentation" },
  NSCalendar: {
    object: "calendarIdentifier timeZone locale",
    integer: "firstWeekday minimumDaysInFirstWeek",
  },
  NSDateComponents: {
    object: "calendar timeZone",
    integer: `era year month day hour minute second week weekday weekdayOrdinal quarter
      weekOfMonth weekOfYear yearForWeekOfYear nanosecond`,
    flag: "isLeapMonth",
  },
  NSOrderedSet: { object: "array" },
  NSHTTPCookie: { object: "properties" },
  UIFont: { object: "fontName", float: "pointSize" },
  NSShadow: { object: "shadowColor", float: "shadowBlurRadius" },
  NSParagraphStyle: {
    integer: "alignment lineBreakMode baseWritingDirection",
    float: `lineSpacing paragraphSpacing headIndent tailIndent firstLineHeadIndent
      minimumLineHeight maximumLineHeight lineHeightMultiple paragraphSpacingBefore
      hyphenationFactor defaultTabInterval`,
  },
  UILocalNotification: {
    object: `fireDate timeZone repeatCalendar alertBody alertAction alertLaunchImage soundName
      userInfo`,
    integer: "repeatInterval applicationIconBadgeNumber",
    flag: "hasAction",
  },
  CLRegion: { object: "identifier" },
};
const KINDS: readonly PropertyKind[] = ["object", "integer", "long", "flag", "float", "double"];
const truth = (value: HostResult): boolean => typeof value === "number" && value !== 0;

async function sameObjects(host: CodingHost, first: number, second: number): Promise<boolean> {
  if (first === second) return true;
  return Boolean(first && second) && truth(await host.send(first, "isEqual:", [second]));
}
interface EqualityHost extends CodingHost {
  isKind(object: number, className: string): boolean;
}

/** isEqual: and hash by content for one class, from the results of its getters. */
function installFields(host: EqualityHost, className: string, fields: Fields): void {
  const getters = KINDS.flatMap((kind) =>
    (fields[kind] ?? "")
      .split(/\s+/u)
      .filter(Boolean)
      .map((getter) => ({ kind, getter })),
  );
  const [leading] = getters;
  host.method(className, false, "isEqual:", async (self, args) => {
    const other = args(Argument.First);
    if (self === other) return 1;
    if (!other || !host.isKind(other, className)) return 0;
    for (const { kind, getter } of getters) {
      const [first = 0, firstHigh = 0] = resultWords(await host.send(self, getter), kind);
      const [second = 0, secondHigh = 0] = resultWords(await host.send(other, getter), kind);
      const same =
        kind === "object"
          ? await sameObjects(host, first, second)
          : first === second && firstHigh === secondHigh;
      if (!same) return 0;
    }
    return 1;
  });
  host.method(className, false, "hash", async (self) => {
    if (!leading) return 0;
    const [value = 0] = resultWords(await host.send(self, leading.getter), leading.kind);
    if (leading.kind !== "object") return integerHash(value);
    return value ? host.send(value, "hash") : 0;
  });
}

interface ColorValues {
  rgba(color: number): readonly number[];
  isGray(color: number): boolean;
  patternImage(color: number): number;
}
/** Equality by content for the value classes; NSObject compares only addresses. */
export function installValueEquality(host: EqualityHost, colors: ColorValues): void {
  for (const [name, fields] of Object.entries(FIELDS)) installFields(host, name, fields);
  host.method("NSValue", false, "isEqual:", (self, args) => {
    const other = args(Argument.First);
    return other && host.isKind(other, "NSValue") ? host.send(self, "isEqualToValue:", [other]) : 0;
  });
  host.method("NSValue", false, "hash", async (self) => {
    const { bytes } = await host.boxed(self);
    return bytes.reduce((hash, byte) => integerHash(hash + byte), bytes.length);
  });
  // Equal text is enough for equal hashes.
  host.method("NSAttributedString", false, "hash", async (self) => {
    const text = await host.send(self, "string");
    return typeof text === "number" && text ? host.send(text, "hash") : 0;
  });
  host.method("UIColor", false, "isEqual:", (self, args) => {
    const other = args(Argument.First);
    if (self === other) return 1;
    if (!other || !host.isKind(other, "UIColor")) return 0;
    const channels = colors.rgba(other);
    return Number(
      colors.isGray(self) === colors.isGray(other) &&
        colors.patternImage(self) === colors.patternImage(other) &&
        colors.rgba(self).every((value, index) => value === channels[index]),
    );
  });
  host.method("UIColor", false, "hash", (self) =>
    colors.rgba(self).reduce((hash, value) => integerHash(hash + doubleHash(value)), 0),
  );
}
