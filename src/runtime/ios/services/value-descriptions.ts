import { doubleFromBigInt, doubleFromBits, floatFromBits } from "../abi/scalars";
import type { CodingHost } from "../foundation/archives/object-coding";
import { byteText } from "../foundation/byte-text";
import type { Eventually } from "../libc/files/eventually";
import type { HostResult } from "../objc/host";

interface DescriptionHost extends CodingHost {
  /** What "%@" prints for an object. */
  described(object: number): Eventually<string>;
}
interface ColorChannels {
  rgba(color: number): readonly number[];
  isGray(color: number): boolean;
}
const HEX = 16;
const G_DIGITS = 6;
/** A number as %g prints the values these texts hold. */
const short = (value: number): string => String(Number(value.toPrecision(G_DIGITS)));
const pointer = (value: HostResult): number => (typeof value === "number" ? value : 0);

const pair = ([first = 0, second = 0]: readonly number[]): string =>
  `{${short(first)}, ${short(second)}}`;
const PAIR = 2;
const STRUCTURES: Readonly<Record<string, (words: readonly number[]) => string>> = {
  "{CGPoint=ff}": (words) => `NSPoint: ${pair(words.map(floatFromBits))}`,
  "{CGSize=ff}": (words) => `NSSize: ${pair(words.map(floatFromBits))}`,
  "{_NSRange=II}": (words) => `NSRange: ${pair(words)}`,
  "{CGRect={CGPoint=ff}{CGSize=ff}}": (words) => {
    const values = words.map(floatFromBits);
    return `NSRect: {${pair(values.slice(0, PAIR))}, ${pair(values.slice(PAIR))}}`;
  },
};

/** The objects of an instance a description is put together from. */
class Parts {
  constructor(
    readonly host: DescriptionHost,
    readonly self: number,
  ) {}
  async object(getter: string): Promise<string | undefined> {
    const value = pointer(await this.host.send(this.self, getter));
    return value ? this.host.described(value) : undefined;
  }
  async word(getter: string): Promise<number> {
    return pointer(await this.host.send(this.self, getter));
  }
  async double(getter: string): Promise<number> {
    const value = await this.host.send(this.self, getter);
    return typeof value === "bigint" ? doubleFromBigInt(value) : 0;
  }
  async header(): Promise<string> {
    const cls = pointer(await this.host.send(this.self, "class"));
    return `<${await this.host.described(cls)}: 0x${this.self.toString(HEX)}>`;
  }
}
const SIZE_DIGITS = 2;
const ACCURACY_DIGITS = 2;
const DEGREE_DIGITS = 8;
const COORDINATE_WORDS = 4;
const signed = (value: number): string => (value < 0 ? "" : "+") + value.toFixed(DEGREE_DIGITS);
const BOLD_TRAIT = 2;
const ITALIC_TRAIT = 1;

const DESCRIPTIONS: Readonly<Record<string, (parts: Parts) => Promise<string>>> = {
  NSValue: async ({ host, self }) => {
    const { encoding, bytes } = await host.boxed(self);
    const structure = STRUCTURES[encoding];
    return structure ? structure([...new Uint32Array(bytes.slice().buffer)]) : byteText(bytes);
  },
  NSError: async (parts) => {
    const code = (await parts.word("code")) | 0;
    const domain = (await parts.object("domain")) ?? "(null)";
    const message = (await parts.object("localizedDescription")) ?? "(null)";
    const info = pointer(await parts.host.send(parts.self, "userInfo"));
    const more = info ? `0x${info.toString(HEX)} ${await parts.host.described(info)}` : "{}";
    return `Error Domain=${domain} Code=${code} "${message}" UserInfo=${more}`;
  },
  NSTimeZone: async (parts) => {
    const daylight = (await parts.word("isDaylightSavingTime")) ? " (Daylight)" : "";
    const offset = (await parts.word("secondsFromGMT")) | 0;
    const name = (await parts.object("name")) ?? "";
    return `${name} (${(await parts.object("abbreviation")) ?? ""}) offset ${offset}${daylight}`;
  },
  NSSortDescriptor: async (parts) => {
    const selector = await parts.word("selector");
    const order = (await parts.word("ascending")) ? "ascending" : "descending";
    const compare = selector ? parts.host.selectorName(selector) : "block";
    return `(${(await parts.object("key")) ?? "(null)"}, ${order}, ${compare})`;
  },
  NSRegularExpression: async (parts) => {
    const options = (await parts.word("options")).toString(HEX);
    return `${await parts.header()} ${(await parts.object("pattern")) ?? ""} 0x${options}`;
  },
  NSNotification: async (parts) => {
    const fields = [`name = ${(await parts.object("name")) ?? "(null)"}`];
    for (const field of ["object", "userInfo"]) {
      const text = await parts.object(field);
      if (text !== undefined) fields.push(`${field} = ${text}`);
    }
    return `NSConcreteNotification 0x${parts.self.toString(HEX)} {${fields.join("; ")}}`;
  },
  NSURLRequest: async (parts) =>
    `${await parts.header()} { URL: ${(await parts.object("URL")) ?? "(null)"} }`,
  NSURLResponse: async (parts) =>
    `${await parts.header()} { URL: ${(await parts.object("URL")) ?? "(null)"} }`,
  NSHTTPURLResponse: async (parts) => {
    const url = (await parts.object("URL")) ?? "(null)",
      headers = (await parts.object("allHeaderFields")) ?? "(null)";
    const status = await parts.word("statusCode");
    return `${await parts.header()} { URL: ${url} } { status code: ${status}, headers ${headers} }`;
  },
  NSAttributedString: async ({ host, self }) => {
    const text = pointer(await host.send(self, "string"));
    const whole = text ? host.text(text) : "";
    let result = "";
    for (let at = 0; at < whole.length;) {
      const { value, end } = await host.attributes(self, at);
      result += whole.slice(at, end) + (value ? await host.described(value) : "{\n}");
      at = end;
    }
    return result;
  },
  UIFont: async (parts) => {
    const traits = await symbolicTraits(parts);
    const size = floatFromBits(await parts.word("pointSize"));
    return [
      `${await parts.header()} font-family: "${(await parts.object("familyName")) ?? ""}"`,
      `font-weight: ${traits & BOLD_TRAIT ? "bold" : "normal"}`,
      `font-style: ${traits & ITALIC_TRAIT ? "italic" : "normal"}`,
      `font-size: ${size.toFixed(SIZE_DIGITS)}pt`,
    ].join("; ");
  },
  CLLocation: async (parts) => {
    const words = await parts.host.structure(parts.self, "coordinate", [], COORDINATE_WORDS);
    const [latitude, latitudeHigh, longitude, longitudeHigh] = words;
    const place = [
      signed(doubleFromBits(latitude ?? 0, latitudeHigh ?? 0)),
      signed(doubleFromBits(longitude ?? 0, longitudeHigh ?? 0)),
    ].join(",");
    const digits = async (getter: string) => (await parts.double(getter)).toFixed(ACCURACY_DIGITS);
    const motion = `speed ${await digits("speed")} mps / course ${await digits("course")}`;
    const accuracy = await digits("horizontalAccuracy");
    const time = (await parts.object("timestamp")) ?? "(null)";
    return `<${place}> +/- ${accuracy}m (${motion}) @ ${time}`;
  },
};
/** Bold and italic from the PostScript name, which is all the font's metrics tell. */
async function symbolicTraits(parts: Parts): Promise<number> {
  const name = (await parts.object("fontName")) ?? "";
  return (
    (/bold/iu.test(name) ? BOLD_TRAIT : 0) | (/italic|oblique/iu.test(name) ? ITALIC_TRAIT : 0)
  );
}

/** -description of the value classes, in the words iOS uses. */
export function installValueDescriptions(host: DescriptionHost, colors: ColorChannels): void {
  for (const [name, describe] of Object.entries(DESCRIPTIONS))
    host.method(name, false, "description", async (self) =>
      host.string(await describe(new Parts(host, self))),
    );
  host.method("UIColor", false, "description", (self) => {
    const [red = 0, green = 0, blue = 0, alpha = 0] = colors.rgba(self);
    return host.string(
      colors.isGray(self)
        ? `UIDeviceWhiteColorSpace ${short(red)} ${short(alpha)}`
        : `UIDeviceRGBColorSpace ${[red, green, blue, alpha].map(short).join(" ")}`,
    );
  });
}
