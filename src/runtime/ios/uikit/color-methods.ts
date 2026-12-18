import { Argument } from "../objc/host";
import { floatBits, floatFromBits } from "../abi/scalars";
import { ColorComponent as Component, type RGBA } from "../../graphics/core-graphics/colors/model";
import { clamp01, hsbToRgb, luminance, rgbToHsb } from "./color-models";
import type { UIKitHost } from "./host";

const COLOR_CLASS = "UIColor";
const COMPONENT_MAX = 255;
const rgb = (red: number, green: number, blue: number): RGBA => [
  red / COMPONENT_MAX,
  green / COMPONENT_MAX,
  blue / COMPONENT_MAX,
  1,
];
const gray = (level: number): RGBA => [level, level, level, 1];
const Group = { Level: 0.9490196, Blue: 0.9686275, Textured: 0.4, Flipside: 0.15 } as const;
const System = {
  red: { red: 255, green: 59, blue: 48 },
  green: { red: 76, green: 217, blue: 100 },
  blue: { red: 0, green: 122, blue: 255 },
  orange: { red: 255, green: 149, blue: 0 },
  yellow: { red: 255, green: 204, blue: 0 },
  pink: { red: 255, green: 45, blue: 85 },
  teal: { red: 90, green: 200, blue: 250 },
  gray: { red: 142, green: 142, blue: 147 },
} as const;
const fromSystem = ({ red, green, blue }: { red: number; green: number; blue: number }) =>
  rgb(red, green, blue);
/** Colors that are class methods with a fixed value; each returns one shared instance. */
const SYSTEM_COLORS: Readonly<Record<string, RGBA>> = {
  systemRedColor: fromSystem(System.red),
  systemGreenColor: fromSystem(System.green),
  systemBlueColor: fromSystem(System.blue),
  systemOrangeColor: fromSystem(System.orange),
  systemYellowColor: fromSystem(System.yellow),
  systemPinkColor: fromSystem(System.pink),
  systemTealColor: fromSystem(System.teal),
  systemGrayColor: fromSystem(System.gray),
  groupTableViewBackgroundColor: [Group.Level, Group.Level, Group.Blue, 1],
  scrollViewTexturedBackgroundColor: gray(Group.Textured),
  underPageBackgroundColor: gray(Group.Textured),
  viewFlipsideBackgroundColor: gray(Group.Flipside),
};

export interface ColorStore {
  readonly gray: ReadonlySet<number>;
  readonly patterns: ReadonlyMap<number, number>;
  rgba(pointer: number): RGBA;
  create(channels: RGBA, gray?: boolean): number;
  initialize(self: number, channels: RGBA, gray: boolean): Promise<number>;
}

const hsba = (args: (index: number) => number): RGBA => {
  const [red, green, blue] = hsbToRgb(
    floatFromBits(args(Argument.First)),
    clamp01(floatFromBits(args(Argument.Second))),
    clamp01(floatFromBits(args(Argument.Third))),
  );
  return [red, green, blue, clamp01(floatFromBits(args(Component.Alpha)))];
};

/** Component getters, HSB construction and the fixed system colors of UIColor. */
export function installColorMethods(host: UIKitHost, colors: ColorStore): void {
  const method = host.method.bind(host, COLOR_CLASS);
  const store = (pointer: number, value: number) => {
    if (pointer) host.write(pointer, floatBits(value));
  };
  const named = new Map<string, number>();
  for (const [name, channels] of Object.entries(SYSTEM_COLORS))
    method(true, name, () => {
      let color = named.get(name);
      if (color === undefined) named.set(name, (color = host.retain(colors.create(channels))));
      return color;
    });
  method(true, "colorWithHue:saturation:brightness:alpha:", (_, args) => colors.create(hsba(args)));
  method(false, "initWithHue:saturation:brightness:alpha:", (self, args) =>
    colors.initialize(self, hsba(args), false),
  );
  const convertible = (self: number) => !colors.patterns.has(self);
  method(false, "getRed:green:blue:alpha:", (self, args) => {
    if (!convertible(self)) return 0;
    colors.rgba(self).forEach((value, index) => store(args(index), value));
    return 1;
  });
  method(false, "getWhite:alpha:", (self, args) => {
    if (!convertible(self)) return 0;
    const channels = colors.rgba(self);
    store(args(Argument.First), colors.gray.has(self) ? (channels[0] ?? 0) : luminance(channels));
    store(args(Argument.Second), channels[Component.Alpha] ?? 1);
    return 1;
  });
  method(false, "getHue:saturation:brightness:alpha:", (self, args) => {
    if (!convertible(self)) return 0;
    const channels = colors.rgba(self);
    rgbToHsb(channels).forEach((value, index) => store(args(index), value));
    store(args(Component.Alpha), channels[Component.Alpha] ?? 1);
    return 1;
  });
}
