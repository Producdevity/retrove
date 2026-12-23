import { Argument } from "../objc/host";
import { GeometryField, WORD_BYTES, floatBits, floatFromBits } from "../abi/scalars";
import { Fonts, type Font } from "./fonts";
import { LabelDrawing } from "./label-drawing";
import { Labels } from "./label-state";
import { lineBreak } from "./text-layout";
import { installStringDrawing, type CurrentContext } from "./string-drawing";
import { UIKitClass, structureMethod, type Rectangle, type UIKitHost } from "./host";
import { installTextViews, type LabelHost } from "./text-view";
import type { TextInputSystem } from "./text-input";
import { installLabelExtras } from "./label-extras";
import { installAttributedDrawing } from "./text/methods";
import { installDocuments } from "./text/documents";
import { installAttributedStrings, type AttributedStrings } from "./text/attributed-string";
import { installTextStyles, type TextStyles } from "./text/styles";
import type { Measure, StyledRun } from "./text/layout";
import { measureWith } from "./text/drawing";

function installProperties(host: UIKitHost, labels: Labels): void {
  for (const [getter, setter, field] of [
    ["text", "setText:", "text"],
    ["font", "setFont:", "font"],
    ["textColor", "setTextColor:", "color"],
    ["shadowColor", "setShadowColor:", "shadowColor"],
    ["highlightedTextColor", "setHighlightedTextColor:", "highlightedColor"],
  ] as const) {
    host.method(UIKitClass.Label, false, getter, (self) => labels.get(self)[field]);
    host.method(UIKitClass.Label, false, setter, (self, args) =>
      labels.replace(self, field, args(Argument.First)),
    );
  }
  for (const [getter, setter, field] of [
    ["textAlignment", "setTextAlignment:", "alignment"],
    ["numberOfLines", "setNumberOfLines:", "lines"],
  ] as const) {
    host.method(UIKitClass.Label, false, getter, (self) => labels.get(self)[field]);
    host.method(UIKitClass.Label, false, setter, (self, args) => {
      labels.get(self)[field] = args(Argument.First);
      labels.changed(self);
    });
  }
  for (const [getter, setter, field] of [
    ["adjustsFontSizeToFitWidth", "setAdjustsFontSizeToFitWidth:", "adjusts"],
    ["isHighlighted", "setHighlighted:", "highlighted"],
    ["isEnabled", "setEnabled:", "enabled"],
  ] as const) {
    host.method(UIKitClass.Label, false, getter, (self) => Number(labels.get(self)[field]));
    host.method(UIKitClass.Label, false, setter, (self, args) => {
      labels.get(self)[field] = Boolean(args(Argument.First));
      labels.changed(self);
    });
  }
  host.method(UIKitClass.Label, false, "setShadowOffset:", (self, args) => {
    labels.get(self).shadowOffset = [
      floatFromBits(args(Argument.First)),
      floatFromBits(args(Argument.Second)),
    ];
    labels.changed(self);
  });
  host.structure(
    UIKitClass.Label,
    false,
    "shadowOffset",
    structureMethod((self, _args, destination) => {
      const [width, height] = labels.get(self).shadowOffset;
      host.write(destination, floatBits(width));
      host.write(destination + WORD_BYTES, floatBits(height));
    }),
  );
  host.method(UIKitClass.Label, false, "lineBreakMode", (self) => labels.get(self).mode);
  host.method(UIKitClass.Label, false, "setLineBreakMode:", (self, args) => {
    labels.get(self).mode = lineBreak(args(Argument.First));
    labels.changed(self);
  });
  host.method(UIKitClass.Label, false, "minimumFontSize", (self) =>
    floatBits(labels.get(self).minimumSize),
  );
  host.method(UIKitClass.Label, false, "setMinimumFontSize:", (self, args) => {
    const size = floatFromBits(args(Argument.First));
    if (!Number.isFinite(size) || size < 0) throw new Error("Invalid minimum font size.");
    labels.get(self).minimumSize = size;
    labels.changed(self);
  });
}
function installConstrainedSizing(host: LabelHost, fonts: Fonts, drawing: LabelDrawing): void {
  host.structure(
    UIKitClass.String,
    false,
    "sizeWithFont:constrainedToSize:lineBreakMode:",
    structureMethod((self, args, destination) => {
      const [width, height] = drawing.measure(
        host.text(self),
        fonts.get(args(Argument.First)),
        floatFromBits(args(Argument.Second)),
        floatFromBits(args(Argument.Third)),
        { mode: lineBreak(args(GeometryField.Height)), lines: 0 },
      );
      host.write(destination, floatBits(width));
      host.write(destination + WORD_BYTES, floatBits(height));
    }),
  );
}

const rectangleFrom = (args: (index: number) => number): Rectangle => [
  floatFromBits(args(GeometryField.X)),
  floatFromBits(args(GeometryField.Y)),
  floatFromBits(args(GeometryField.Width)),
  floatFromBits(args(GeometryField.Height)),
];

export function installLabels(
  host: LabelHost,
  current?: CurrentContext,
): {
  has(pointer: number): boolean;
  font(pointer: number): Font;
  size(pointer: number, width?: number): [number, number];
  draw(pointer: number, context: CanvasRenderingContext2D): void;
  /** What a CATextLayer lays its text out with. */
  text: { fonts: Fonts; styles: TextStyles; strings: AttributedStrings; measure: Measure };
  /** Sets what follows a change of the text of a view. */
  readonly onTextSet: (follow: (self: number) => Promise<void>) => void;
  /** Installs UITextView once UIScrollView exists. */
  installTextViews(scrollDealloc: (self: number) => unknown, input: TextInputSystem): void;
  /** The width of text in a font; undefined where nothing can measure it. */
  width(text: string, font: Font): number | undefined;
  close(): void;
} {
  const fonts = new Fonts(host);
  fonts.install();
  const labels = new Labels(host, fonts);
  const attributed = { runs: new Map<number, StyledRun[]>() };
  const drawing = new LabelDrawing(host, labels, fonts, attributed.runs);
  host.hostClass(UIKitClass.Label, UIKitClass.View);
  host.method(UIKitClass.Label, false, "init", (self) => {
    labels.get(self);
    return self;
  });
  host.method(UIKitClass.Label, false, "initWithFrame:", (self, args) => {
    labels.get(self);
    return host.setFrame(self, rectangleFrom(args));
  });
  host.method(UIKitClass.Label, false, "sizeToFit", (self) => drawing.fit(self));
  host.method(UIKitClass.Label, false, "drawTextInRect:", (self, args) => {
    const rectangle = rectangleFrom(args);
    current?.((context) => drawing.draw(self, context, rectangle));
  });
  host.method(UIKitClass.Label, false, "dealloc", (self) => labels.destroy(self));
  installProperties(host, labels);
  installStringDrawing(host, fonts, (...input) => drawing.measure(...input), current);
  const styles = installTextStyles(host);
  const strings = installAttributedStrings(host);
  installDocuments(host, strings.tools, styles.parts);
  installAttributedDrawing({ host, fonts, styles, strings, current, document: host.document });
  const attributedTextFor = installLabelExtras(
    host,
    labels,
    drawing,
    fonts,
    strings,
    styles,
    attributed,
  );
  installConstrainedSizing(host, fonts, drawing);
  return {
    has: (pointer) => labels.has(pointer),
    font: (pointer: number) => fonts.get(pointer),
    size: (pointer) => drawing.size(pointer),
    draw: (pointer, context) => drawing.draw(pointer, context),
    text: {
      ...{ fonts, styles, strings },
      measure: (text, style) => measureWith(drawing.measurementContext())(text, style),
    },
    width: (text, font) => drawing.width(text, font),
    onTextSet: (follow) => {
      labels.textSet = follow;
    },
    installTextViews: (scrollDealloc, input) => {
      installTextViews(host, labels, fonts, scrollDealloc, input);
      attributedTextFor("UITextView");
    },
    close: () => {
      fonts.close();
      labels.clear();
    },
  };
}
