import { CoreAnimationSymbols } from "../animation/core-animation-symbols";
import { defaultFont, type Font, type Fonts } from "../fonts";
import { cssColor } from "../layer-colors";
import { layerExtras, type StoredProperties } from "../layer-extras";
import { LineBreak, layoutText, TextAlignment } from "../text-layout";
import type { AttributedStrings } from "../text/attributed-string";
import { drawLines, measureWith } from "../text/drawing";
import { layoutAttributed, type Style, type StyledRun } from "../text/layout";
import { installDrawingLayer, type DrawingLayerHost } from "./drawing-layer";
import type { LayerPainter, PaintHost } from "./layer-painters";
import { storedFlag, storedGraphic, storedNumber, storedObject, storedText } from "./layer-values";

export const TEXT_CLASS = "CATextLayer";
const DEFAULT_FONT_SIZE = 36;
const DEFAULT_FONT_NAME = "Helvetica";
const FONT = "font";
const ALIGNMENTS: Readonly<Record<string, number>> = {
  [CoreAnimationSymbols._kCAAlignmentLeft]: TextAlignment.Left,
  [CoreAnimationSymbols._kCAAlignmentCenter]: TextAlignment.Center,
  [CoreAnimationSymbols._kCAAlignmentRight]: TextAlignment.Right,
};
const TRUNCATIONS: Readonly<Record<string, LineBreak>> = {
  [CoreAnimationSymbols._kCATruncationStart]: LineBreak.Head,
  [CoreAnimationSymbols._kCATruncationEnd]: LineBreak.Tail,
  [CoreAnimationSymbols._kCATruncationMiddle]: LineBreak.Middle,
};

const PROPERTIES: StoredProperties = {
  numbers: [["fontSize", "setFontSize:", [DEFAULT_FONT_SIZE]]],
  flags: [
    ["isWrapped", "setWrapped:", "wrapped", false],
    [
      "allowsFontSubpixelQuantization",
      "setAllowsFontSubpixelQuantization:",
      "allowsFontSubpixelQuantization",
      false,
    ],
  ],
  texts: [
    ["alignmentMode", "setAlignmentMode:", CoreAnimationSymbols._kCAAlignmentNatural],
    ["truncationMode", "setTruncationMode:", CoreAnimationSymbols._kCATruncationNone],
  ],
  objects: [["string", "setString:"]],
};

export interface TextLayerHost extends DrawingLayerHost {
  /** Whether the pointer is an Objective-C object, rather than a Quartz or CoreText value. */
  isObject(pointer: number): boolean;
}

/** CATextLayer: its string and font are retained when they are objects. */
export function installTextLayer(host: TextLayerHost): void {
  installDrawingLayer(host, {
    className: TEXT_CLASS,
    properties: PROPERTIES,
    graphics: [["foregroundColor", "setForegroundColor:"]],
    colors: [["foregroundColor", "kCGColorWhite"]],
    initialize: (self) => {
      layerExtras(host.view(self)).objects.set(FONT, host.retain(host.string(DEFAULT_FONT_NAME)));
    },
  });
  const extras = (self: number) => layerExtras(host.view(self));
  host.method(TEXT_CLASS, false, FONT, (self) => {
    const { objects, weak } = extras(self);
    return objects.get(FONT) || weak.get(FONT) || 0;
  });
  host.method(TEXT_CLASS, false, "setFont:", async (self, args) => {
    const { objects, weak } = extras(self),
      previous = objects.get(FONT) ?? 0;
    const retained = args(0) && host.isObject(args(0));
    objects.set(FONT, retained ? host.retain(args(0)) : 0);
    weak.set(FONT, retained ? 0 : args(0));
    host.view(self).needsDisplay = true;
    if (previous) await host.release(previous);
  });
}

export interface TextDeps {
  readonly fonts: Pick<Fonts, "has" | "get" | "resolve">;
  /** The attributed string behind a pointer, if it is one. */
  model(pointer: number): Promise<AttributedModel | undefined>;
  runs(model: AttributedModel, defaults: Style): Promise<StyledRun[]>;
}
type AttributedModel = NonNullable<ReturnType<AttributedStrings["model"]>>;

async function layerFont(
  host: PaintHost,
  { fonts }: TextDeps,
  pointer: number,
  size: number,
): Promise<Font> {
  if (pointer && fonts.has(pointer)) return { ...fonts.get(pointer), size };
  const named = pointer ? await fonts.resolve(host.text(pointer), size) : undefined;
  return named ?? { ...defaultFont, size };
}

export function textPainter(host: PaintHost, deps: () => TextDeps | undefined): LayerPainter {
  return {
    probe: "setAlignmentMode:",
    async draw(_layer, state, context) {
      const text = deps();
      const pointer = storedObject(state, "string");
      const [x, y, width, height] = state.bounds;
      if (!text || !pointer || width <= 0 || height <= 0) return;
      const wrapped = storedFlag(state, "wrapped", false);
      const mode = TRUNCATIONS[storedText(state, "truncationMode", "")];
      const color = host.graphics()?.colors.rgba(storedGraphic(state, "foregroundColor"));
      const font = await layerFont(
        host,
        text,
        storedObject(state, FONT) || layerExtras(state).weak.get(FONT) || 0,
        storedNumber(state, "fontSize", DEFAULT_FONT_SIZE),
      );
      const base: Style = {
        font,
        color: color ? cssColor(color) : "white",
        background: undefined,
        underline: false,
        strikethrough: false,
        kern: 0,
        baseline: 0,
        shadow: undefined,
        alignment: ALIGNMENTS[storedText(state, "alignmentMode", "")] ?? TextAlignment.Left,
        lineBreak: wrapped ? LineBreak.Word : LineBreak.Clip,
        lineSpacing: 0,
        minimumLineHeight: 0,
        maximumLineHeight: 0,
      };
      const measure = measureWith(context);
      const model = await text.model(pointer);
      let content = model?.text ?? host.text(pointer);
      let runs: StyledRun[] = [{ start: 0, length: content.length, style: base }];
      if (model) runs = await text.runs(model, base);
      else if (!wrapped && mode !== undefined) {
        const fit = layoutText(content, width, mode, 1, (value) => measure(value, base))[0];
        content = fit ?? "";
        runs = [{ start: 0, length: content.length, style: base }];
      }
      const lines = layoutAttributed(
        content,
        runs,
        { width, maximumLines: wrapped ? 0 : 1 },
        measure,
      );
      context.save();
      context.beginPath();
      context.rect(x, y, width, height);
      context.clip();
      drawLines(context, lines, x, y, width);
      context.restore();
    },
  };
}
