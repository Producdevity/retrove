import { catalogFont } from "../../uikit/font-catalog";
import { defaultFont, type Fonts } from "../../uikit/fonts";
import { SkClass } from "../constants";
import { Properties, type SkHost } from "../host";
import { contentOf, type LabelContent } from "./node-state";
import type { NodeStore } from "./store";

const CLASS = SkClass.Label;

/** SKLabelNode. */
export function installLabels(host: SkHost, store: NodeStore, fonts: () => Fonts): void {
  const labelOf = (self: number) => contentOf(store.of(self), "label");
  const setFont = async (label: LabelContent, name: string) => {
    label.fontName = name;
    label.font =
      (await fonts().resolve(name, label.fontSize)) ??
      catalogFont(name, label.fontSize) ??
      defaultFont;
    label.version++;
  };
  host.method(CLASS, true, "labelNodeWithFontNamed:", async (self, args) =>
    host.autorelease(await host.object(host.alloc(self), "initWithFontNamed:", [args(0)])),
  );
  host.method(CLASS, false, "initWithFontNamed:", async (self, args) => {
    if (args(0)) await setFont(labelOf(self), host.text(args(0)));
    return self;
  });
  const properties = new Properties<LabelContent>(host, CLASS, labelOf);
  properties.method("fontName", (self) => host.string(labelOf(self).fontName));
  properties.method("setFontName:", (self, args) =>
    args(0) ? setFont(labelOf(self), host.text(args(0))) : undefined,
  );
  properties.method("text", (self) => {
    const { text } = labelOf(self);
    return text === undefined ? 0 : host.string(text);
  });
  properties.method("setText:", (self, args) => {
    const label = labelOf(self),
      text = args(0) ? host.text(args(0)) : undefined;
    if (label.text === text) return;
    label.text = text;
    label.version++;
  });
  properties.float(
    "fontSize",
    (label) => label.fontSize,
    (label, size) => {
      label.fontSize = size;
      label.version++;
    },
  );
  for (const [name, field] of [
    ["horizontalAlignmentMode", "horizontal"],
    ["verticalAlignmentMode", "vertical"],
  ] as const)
    properties.integer(
      name,
      (label) => label[field],
      (label, mode) => {
        label[field] = mode;
        label.version++;
      },
    );
  installColors(host, properties, labelOf);
}
function installColors(
  host: SkHost,
  properties: Properties<LabelContent>,
  labelOf: (self: number) => LabelContent,
): void {
  properties.integer(
    "blendMode",
    (label) => label.blendMode,
    (label, mode) => {
      label.blendMode = mode;
    },
  );
  properties.float(
    "colorBlendFactor",
    (label) => label.blendFactor,
    (label, factor) => {
      label.blendFactor = factor;
    },
  );
  properties.color(
    "fontColor",
    (label) => label.fontColor,
    (label, color) => {
      label.fontColor = color;
    },
  );
  properties.method("color", (self) => {
    const { color } = labelOf(self);
    return color ? host.color(color) : 0;
  });
  properties.method("setColor:", (self, args) => {
    labelOf(self).color = args(0) ? host.rgba(args(0)) : undefined;
  });
}
