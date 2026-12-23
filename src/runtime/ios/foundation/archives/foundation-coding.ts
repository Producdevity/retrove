import { floatBits, floatFromBits } from "../../abi/scalars";
import { FORMATTER_CODINGS } from "./formatter-coding";
import { geometryText, geometryValues } from "./geometry-coding";
import {
  installObjectCoding,
  propertyCoding,
  type CodingHost,
  type ObjectCoding,
} from "./object-coding";
import { REQUEST_CODINGS } from "./request-coding";

const pointer = (value: unknown): number => (typeof value === "number" ? value : 0);
/** Codes a class through one getter that gives its whole state and the initializer that takes it. */
function singleValue(key: string, getter: string, initializer: string): ObjectCoding {
  return {
    encode: (self, writer) => writer.property(self, getter, "object", key),
    decode: async (self, reader) =>
      pointer(await reader.host.send(self, initializer, [await reader.object(key)])),
  };
}
/** Codes a class through the object a factory makes from one archived value. */
function factoryValue(
  key: string,
  getter: string,
  className: string,
  factory: string,
  trailing: readonly number[] = [],
): ObjectCoding {
  return {
    encode: (self, writer) => writer.property(self, getter, "object", key),
    decode: async (self, reader) => {
      const { host } = reader;
      const value = await reader.object(key);
      const made = await host.send(host.classNamed(className), factory, [value, ...trailing]);
      return reader.replace(self, made);
    },
  };
}

const error: ObjectCoding = {
  async encode(self, writer) {
    await writer.property(self, "domain", "object", "NSDomain");
    await writer.property(self, "code", "integer", "NSCode");
    await writer.property(self, "userInfo", "object", "NSUserInfo");
  },
  decode: async (self, reader) =>
    pointer(
      await reader.host.send(self, "initWithDomain:code:userInfo:", [
        await reader.object("NSDomain"),
        await reader.integer("NSCode"),
        await reader.object("NSUserInfo"),
      ]),
    ),
};
const NAMED_FIELDS = {
  NSException: ["NS.reason", "reason", "initWithName:reason:userInfo:"],
  NSNotification: ["NS.object", "object", "initWithName:object:userInfo:"],
} as const;
function named([key, getter, initializer]: readonly [string, string, string]): ObjectCoding {
  return {
    async encode(self, writer) {
      await writer.property(self, "name", "object", "NS.name");
      await writer.property(self, getter, "object", key);
      await writer.property(self, "userInfo", "object", "NS.userinfo");
    },
    decode: async (self, reader) =>
      pointer(
        await reader.host.send(self, initializer, [
          await reader.object("NS.name"),
          await reader.object(key),
          await reader.object("NS.userinfo"),
        ]),
      ),
  };
}
const url: ObjectCoding = {
  async encode(self, writer) {
    await writer.property(self, "baseURL", "object", "NS.base");
    await writer.property(self, "relativeString", "object", "NS.relative");
  },
  decode: async (self, reader) =>
    pointer(
      await reader.host.send(self, "initWithString:relativeToURL:", [
        await reader.object("NS.relative"),
        await reader.object("NS.base"),
      ]),
    ),
};
const sortDescriptor: ObjectCoding = {
  async encode(self, writer) {
    const { host } = writer;
    if (await host.send(self, "comparator"))
      throw new Error("A sort descriptor with a comparator block cannot be archived.");
    await writer.property(self, "key", "object", "NSKey");
    await writer.property(self, "ascending", "flag", "NSAscending");
    const selector = pointer(await host.send(self, "selector"));
    if (selector) await writer.plain("NSSelector", host.selectorName(selector));
  },
  async decode(self, reader) {
    const { host } = reader;
    const selector = await reader.text("NSSelector");
    return pointer(
      await host.send(self, "initWithKey:ascending:selector:", [
        await reader.object("NSKey"),
        ...(await reader.words("flag", "NSAscending")),
        host.selector(selector || "compare:"),
      ]),
    );
  },
};
const expression: ObjectCoding = {
  encode: (self, writer) => writer.property(self, "description", "object", "NSExpressionFormat"),
  async decode(self, reader) {
    const { host } = reader;
    const format = await reader.object("NSExpressionFormat");
    const cls = host.classNamed("NSExpression");
    return reader.replace(
      self,
      await host.send(cls, "expressionWithFormat:argumentArray:", [format, host.array([])]),
    );
  },
};
const regularExpression: ObjectCoding = {
  async encode(self, writer) {
    await writer.property(self, "pattern", "object", "NSPattern");
    await writer.property(self, "options", "integer", "NSOptions");
  },
  decode: async (self, reader) =>
    pointer(
      await reader.host.send(self, "initWithPattern:options:error:", [
        await reader.object("NSPattern"),
        await reader.integer("NSOptions"),
        0,
      ]),
    ),
};
const calendar = propertyCoding(
  { object: "locale timeZone", integer: "firstWeekday minimumDaysInFirstWeek" },
  async (self, reader) =>
    pointer(
      await reader.host.send(self, "initWithCalendarIdentifier:", [
        await reader.object("NS.identifier"),
      ]),
    ),
);

/** NSValue's structures by type encoding, with the key and the kind number of the common ones. */
const Structure = {
  Point: { encoding: "{CGPoint=ff}", key: "NS.pointval", special: 1, floats: 2 },
  Size: { encoding: "{CGSize=ff}", key: "NS.sizeval", special: 2, floats: 2 },
  Rect: {
    encoding: "{CGRect={CGPoint=ff}{CGSize=ff}}",
    key: "NS.rectval",
    special: 3,
    floats: 4,
  },
} as const;
const RANGE = { encoding: "{_NSRange=II}", special: 4 } as const;
const SPECIAL = "NS.special";
const RangeKey = { Location: "NS.rangeval.location", Length: "NS.rangeval.length" } as const;
/** Any other structure of numbers, by its encoding. */
const OtherKey = { Encoding: "NS.objCType", Bytes: "NS.data" } as const;
const POINTERS = /[@#:^*?]/u;
const pairs = (values: readonly string[]): string => `{${values.join(", ")}}`;
const PAIR = 2;
const structureText = (values: readonly string[]): string =>
  values.length > PAIR
    ? pairs([pairs(values.slice(0, PAIR)), pairs(values.slice(PAIR))])
    : pairs(values);

const value: ObjectCoding = {
  async encode(self, writer) {
    const { host } = writer;
    const { encoding, bytes } = await host.boxed(self);
    const words = [...new Uint32Array(bytes.slice().buffer)];
    const common = Object.values(Structure).find((entry) => entry.encoding === encoding);
    if (common) {
      await writer.plain(common.key, geometryText(words.map(floatFromBits), structureText));
      return writer.integer(SPECIAL, common.special);
    }
    if (encoding === RANGE.encoding) {
      await writer.integer(RangeKey.Location, words[0] ?? 0);
      await writer.integer(RangeKey.Length, words[1] ?? 0);
      return writer.integer(SPECIAL, RANGE.special);
    }
    if (POINTERS.test(encoding)) throw new Error("An NSValue with a pointer cannot be archived.");
    await writer.plain(OtherKey.Encoding, encoding);
    return writer.plain(OtherKey.Bytes, bytes);
  },
  async decode(self, reader) {
    const { host } = reader;
    const special = await reader.integer(SPECIAL);
    const common = Object.values(Structure).find((entry) => entry.special === special);
    if (common) {
      const values = geometryValues(await reader.text(common.key), common.floats);
      return host.box(
        self,
        new Uint8Array(Uint32Array.from(values, floatBits).buffer),
        common.encoding,
      );
    }
    if (special === RANGE.special) {
      const range = [
        await reader.integer(RangeKey.Location),
        await reader.integer(RangeKey.Length),
      ];
      return host.box(self, new Uint8Array(Uint32Array.from(range).buffer), RANGE.encoding);
    }
    const bytes = await reader.plain(OtherKey.Bytes);
    if (!(bytes instanceof Uint8Array)) throw new Error("Invalid archived NSValue.");
    return host.box(self, bytes, await reader.text(OtherKey.Encoding));
  },
};
const CODINGS: Readonly<Record<string, ObjectCoding>> = {
  NSValue: value,
  NSURL: url,
  NSError: error,
  NSException: named(NAMED_FIELDS.NSException),
  NSNotification: named(NAMED_FIELDS.NSNotification),
  NSSortDescriptor: sortDescriptor,
  NSRegularExpression: regularExpression,
  NSExpression: expression,
  NSLocale: singleValue("NS.identifier", "localeIdentifier", "initWithLocaleIdentifier:"),
  NSTimeZone: singleValue("NS.name", "name", "initWithName:"),
  NSUUID: singleValue("NS.uuidstring", "UUIDString", "initWithUUIDString:"),
  NSDecimalNumber: singleValue("NS.string", "stringValue", "initWithString:"),
  NSPredicate: factoryValue(
    "NSPredicateFormat",
    "predicateFormat",
    "NSPredicate",
    "predicateWithFormat:argumentArray:",
    [0],
  ),
  NSCharacterSet: factoryValue(
    "NSBitmap",
    "bitmapRepresentation",
    "NSCharacterSet",
    "characterSetWithBitmapRepresentation:",
  ),
  NSMutableCharacterSet: factoryValue(
    "NSBitmap",
    "bitmapRepresentation",
    "NSMutableCharacterSet",
    "characterSetWithBitmapRepresentation:",
  ),
  NSDateComponents: propertyCoding({
    object: "calendar timeZone",
    integer: `era year month day hour minute second week weekday weekdayOrdinal quarter
      weekOfMonth weekOfYear yearForWeekOfYear nanosecond`,
    flag: "isLeapMonth",
  }),
  NSCalendar: {
    async encode(self, writer) {
      await writer.property(self, "calendarIdentifier", "object", "NS.identifier");
      await calendar.encode(self, writer);
    },
    decode: (self, reader) => calendar.decode(self, reader),
  },
  ...REQUEST_CODINGS,
  ...FORMATTER_CODINGS,
};

/** NSCoding for the Foundation classes that are not property lists. */
export function installFoundationCoding(host: CodingHost): void {
  for (const [name, coding] of Object.entries(CODINGS)) installObjectCoding(host, name, coding);
}
