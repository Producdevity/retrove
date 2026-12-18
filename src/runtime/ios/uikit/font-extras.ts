import { floatBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { FONT_FAMILIES, familyOfName } from "./font-catalog";
import { installFontDescriptors } from "./font-descriptors";
import { fontAscender, fontCapHeight, fontDescender, fontXHeight } from "./font-metrics";
import { fontLineHeight, type Fonts } from "./fonts";
import { objectResult, type UIKitHost } from "./host";

const FONT = "UIFont";
const ARRAY = "NSMutableArray";

/** Metrics, family enumeration and descriptor bridging for UIFont. */
export function installFontExtras(host: UIKitHost, fonts: Fonts): void {
  const metric = (selector: string, measure: (font: ReturnType<Fonts["get"]>) => number) =>
    host.method(FONT, false, selector, (self) => floatBits(measure(fonts.get(self))));
  metric("ascender", fontAscender);
  metric("descender", fontDescender);
  metric("capHeight", fontCapHeight);
  metric("xHeight", fontXHeight);
  metric("leading", (font) =>
    Math.max(0, fontLineHeight(font) - fontAscender(font) + fontDescender(font)),
  );
  host.method(FONT, false, "familyName", (self) => host.string(familyOfName(fonts.get(self).name)));
  const strings = async (values: readonly string[]): Promise<number> => {
    const array = objectResult(await host.send(host.hostClass(ARRAY, "NSObject"), "array"));
    for (const value of values) await host.send(array, "addObject:", [host.string(value)]);
    return array;
  };
  host.method(FONT, true, "familyNames", () => strings(FONT_FAMILIES.map((family) => family.name)));
  host.method(FONT, true, "fontNamesForFamilyName:", (_klass, args) => {
    const wanted = host.text(args(Argument.First)).toLowerCase();
    const family = FONT_FAMILIES.find((each) => each.name.toLowerCase() === wanted);
    return strings(family ? family.faces.map((face) => face.name) : []);
  });
  installFontDescriptors(host, fonts);
}
