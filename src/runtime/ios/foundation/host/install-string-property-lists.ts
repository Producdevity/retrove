import { parseXmlPlist } from "../../../formats/plist/xml";
import { plistDictionary } from "../../../formats/plist/values";
import type { PlistValue } from "../../../formats/plist/values";
import { GuestRaise } from "../exceptions";
import { parseStringsTable } from "../localized-strings";
import { parseOpenStepPlist } from "../text/openstep-plist";
import type { FoundationContext } from "./types";

const STRING = "NSString";
const PARSE_ERROR = "NSParseErrorException";
const XML_PREFIX = /^\s*<(?:\?xml|!DOCTYPE|plist)/u;

function parseFailure(error: unknown): GuestRaise {
  return new GuestRaise(PARSE_ERROR, error instanceof Error ? error.message : "Parse error");
}

export function installStringPropertyLists(ctx: FoundationContext): void {
  const { method, h, text } = ctx;
  const encoder = new TextEncoder();
  method(STRING, false, "propertyList", (self) => {
    const source = text(self);
    try {
      const value: PlistValue = XML_PREFIX.test(source)
        ? parseXmlPlist(encoder.encode(source))
        : parseOpenStepPlist(source);
      return h.property(value);
    } catch (error) {
      throw parseFailure(error);
    }
  });
  method(STRING, false, "propertyListFromStringsFileFormat", (self) => {
    try {
      return h.property(plistDictionary(parseStringsTable(encoder.encode(text(self)))));
    } catch (error) {
      throw parseFailure(error);
    }
  });
}
