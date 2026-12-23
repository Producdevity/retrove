import { structureMethod, objectResult, type UIKitHost } from "./host";
import { Argument } from "../objc/host";
import { GeometryField, WORD_BYTES, floatBits, floatFromBits } from "../abi/scalars";
import type { LabelDrawing } from "./label-drawing";
import type { Labels } from "./label-state";
import type { Fonts } from "./fonts";
import { AttributedText } from "./text/attributed-model";
import type { AttributedStrings } from "./text/attributed-string";
import type { StyledRun } from "./text/layout";
import { styledRuns } from "./text/styling";
import type { TextStyles } from "./text/styles";
import { TextAttribute } from "./text/symbols";

const CLASS = "UILabel";
const HALF = 2;
/** UIBaselineAdjustmentAlignBaselines. */
const DEFAULT_BASELINE = 0;
interface Extras {
  baseline: number;
  scale: number;
  preferredWidth: number;
  letterSpacing: boolean;
  expansion: boolean;
}

export interface AttributedLabels {
  readonly runs: Map<number, StyledRun[]>;
}

/**
 * The remaining UILabel selectors: scale factor, baseline, text rects and attributed text.
 * Returns the installer of attributedText for another class that draws like a label.
 */
export function installLabelExtras(
  host: UIKitHost,
  labels: Labels,
  drawing: LabelDrawing,
  fonts: Fonts,
  strings: AttributedStrings,
  styles: TextStyles,
  attributed: AttributedLabels,
): (className: string) => void {
  const extras = new Map<number, Extras>();
  const get = (self: number): Extras => {
    let value = extras.get(self);
    if (!value)
      extras.set(
        self,
        (value = {
          baseline: DEFAULT_BASELINE,
          scale: 0,
          preferredWidth: 0,
          letterSpacing: false,
          expansion: false,
        }),
      );
    return value;
  };
  const sources = new Map<number, number>();
  const clear = async (self: number) => {
    attributed.runs.delete(self);
    const old = sources.get(self);
    sources.delete(self);
    if (old) await host.release(old);
  };
  labels.textChanged = (self) => void clear(self);
  host.method(CLASS, false, "baselineAdjustment", (self) => get(self).baseline);
  host.method(CLASS, false, "setBaselineAdjustment:", (self, args) => {
    get(self).baseline = args(Argument.First);
  });
  host.method(CLASS, false, "minimumScaleFactor", (self) => floatBits(get(self).scale));
  host.method(CLASS, false, "setMinimumScaleFactor:", (self, args) => {
    const scale = floatFromBits(args(Argument.First));
    get(self).scale = scale;
    labels.get(self).minimumSize = fonts.get(labels.get(self).font).size * scale;
    labels.changed(self);
  });
  host.method(CLASS, false, "preferredMaxLayoutWidth", (self) =>
    floatBits(get(self).preferredWidth),
  );
  host.method(CLASS, false, "setPreferredMaxLayoutWidth:", (self, args) => {
    get(self).preferredWidth = floatFromBits(args(Argument.First));
  });
  for (const [getter, setter, key] of [
    ["adjustsLetterSpacingToFitWidth", "setAdjustsLetterSpacingToFitWidth:", "letterSpacing"],
    ["showsExpansionTextWhenTruncated", "setShowsExpansionTextWhenTruncated:", "expansion"],
  ] as const) {
    host.method(CLASS, false, getter, (self) => Number(get(self)[key]));
    host.method(CLASS, false, setter, (self, args) => {
      get(self)[key] = Boolean(args(Argument.First));
    });
  }
  installTextRect(host, drawing);
  const attributedText = (className: string) =>
    installAttributedText(
      host,
      className,
      labels,
      strings,
      styles,
      fonts,
      attributed,
      sources,
      clear,
    );
  attributedText(CLASS);
  return attributedText;
}

function installAttributedText(
  host: UIKitHost,
  className: string,
  labels: Labels,
  strings: AttributedStrings,
  styles: TextStyles,
  fonts: Fonts,
  attributed: AttributedLabels,
  sources: Map<number, number>,
  clear: (self: number) => Promise<void>,
): void {
  host.method(className, false, "attributedText", async (self) => {
    const source = sources.get(self);
    if (source) return source;
    const state = labels.get(self);
    const model = new AttributedText({ retain: (pointer) => host.retain(pointer) });
    const found = new Map<string, number>([[TextAttribute.Font, state.font]]);
    if (state.color) found.set(TextAttribute.ForegroundColor, state.color);
    model.assign(state.text ? host.text(state.text) : "", found);
    const result = strings.create(model);
    model.clear();
    await strings.release(model);
    return result;
  });
  host.method(className, false, "setAttributedText:", async (self, args) => {
    const pointer = args(Argument.First);
    await clear(self);
    const model = await strings.source(pointer);
    if (!pointer || !model) {
      await labels.replace(self, "text", 0);
      return;
    }
    const text = objectResult(await host.send(pointer, "string"));
    await labels.replace(self, "text", text, false);
    sources.set(self, host.retain(pointer));
    attributed.runs.set(self, await styledRuns(host, fonts, styles, model));
    labels.changed(self);
    await labels.textSet?.(self);
  });
}

function installTextRect(host: UIKitHost, drawing: LabelDrawing): void {
  host.structure(
    CLASS,
    false,
    "textRectForBounds:limitedToNumberOfLines:",
    structureMethod((self, args, destination) => {
      const [x, y, boundsWidth, boundsHeight] = [
        GeometryField.X,
        GeometryField.Y,
        GeometryField.Width,
        GeometryField.Height,
      ].map((index) => floatFromBits(args(index)));
      const [width, height] = drawing.size(
        self,
        boundsWidth,
        boundsHeight,
        args(GeometryField.Height + 1),
      );
      [x, (y ?? 0) + ((boundsHeight ?? 0) - height) / HALF, width, height].forEach((value, index) =>
        host.write(destination + index * WORD_BYTES, floatBits(value ?? 0)),
      );
    }),
  );
}
