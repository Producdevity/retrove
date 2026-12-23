import { applyToPoint, concat, type AffineTransform } from "../../core-graphics/affine";
import type { RasterContext } from "../../core-graphics/bitmap-context";
import { mapped, replay, type Segment } from "../../core-graphics/paths";
import type { ShownGlyph } from "../fonts/font";
import { fieldsOf, numberValue, type PdfObject } from "../file/objects";
import { matrixOperand } from "./path-operators";
import { operandNumbers, type Handler, type Painter } from "./painter";
import { fontKey } from "./prepare";
import { INITIAL_STATE } from "./state";
import { Surface } from "./surface";

const MILLI = 1000;
const PERCENT = 100;
/** Canvas text is drawn at this size and scaled, since browsers round small sizes. */
const DRAWN_SIZE = 100;
const Mode = { Stroke: 1, FillStroke: 2, Invisible: 3, Clip: 4 } as const;
const IDENTITY: AffineTransform = [1, 0, 0, 1, 0, 0];

function modes(mode: number): { fill: boolean; stroke: boolean; clip: boolean } {
  const base = mode % Mode.Clip;
  return {
    fill: base === 0 || base === Mode.FillStroke,
    stroke: base === Mode.Stroke || base === Mode.FillStroke,
    clip: mode >= Mode.Clip,
  };
}
/** Draws a character with a font of the system, as wide as the document says; returns the width. */
function drawSystemText(
  painter: Painter,
  text: string,
  advance: number | undefined,
  matrix: AffineTransform,
): number {
  const { state, surface, scene, canvas } = painter,
    { font } = state.text;
  if (!font) return 0;
  const css = scene.systemFont(font.look, DRAWN_SIZE);
  canvas.save();
  canvas.font = css;
  const natural = canvas.measureText(text).width / DRAWN_SIZE;
  canvas.restore();
  const width = advance ?? natural,
    squeeze = natural > 0 && width > 0 ? width / natural : 1;
  const draw = (stroke: boolean) => (target: RasterContext) => {
    target.save();
    target.transform(...matrix);
    target.scale(squeeze / DRAWN_SIZE, -1 / DRAWN_SIZE);
    target.font = css;
    target.textAlign = "left";
    target.textBaseline = "alphabetic";
    if (stroke) {
      const [a, b, c, d] = matrix;
      target.lineWidth = (state.lineWidth * DRAWN_SIZE) / (Math.sqrt(Math.abs(a * d - b * c)) || 1);
      target.strokeText(text, 0, 0);
    } else target.fillText(text, 0, 0);
    target.restore();
  };
  const { fill, stroke } = modes(state.text.mode);
  if (fill) surface.shape(state.fill, state.fillAlpha, state, draw(false));
  if (stroke) surface.shape(state.stroke, state.strokeAlpha, state, draw(true));
  return width;
}
function drawProcedure(painter: Painter, glyph: ShownGlyph, matrix: AffineTransform): void {
  const { state, canvas, scene, resources } = painter,
    drawings = state.text.font?.drawings;
  if (!glyph.procedure || !drawings || state.text.mode === Mode.Invisible) return;
  const operations = scene.streamOperations(glyph.procedure);
  // `d1` means the glyph is a shape in the current color; `d0` that it brings its own.
  const colored = !operations.slice(0, 1).some(({ operator }) => operator === "d1");
  canvas.save();
  canvas.transform(...concat(drawings.matrix, matrix));
  painter.nested(operations, {
    state: { ...state, stroke: state.fill, text: INITIAL_STATE.text, lineWidth: 1 },
    surface: new Surface(canvas),
    resources: drawings.resources ?? resources,
    colored: colored && painter.setting.colored,
  });
  canvas.restore();
}

function show(painter: Painter, bytes: Uint8Array): void {
  const { text } = painter.state,
    { font, size, stretch } = text;
  if (!font) return;
  const outlines: Segment[] = [];
  for (const glyph of font.glyphs(bytes)) {
    const [originX, originY] = glyph.origin;
    const matrix = concat(
      [size * stretch, 0, 0, size, -originX * size * stretch, text.rise - originY * size],
      painter.textMatrix,
    );
    let { advance } = glyph;
    if (glyph.outline)
      for (const segment of glyph.outline)
        outlines.push(mapped(segment, ([x, y]) => applyToPoint(matrix, x, y), 1));
    else if (glyph.procedure) drawProcedure(painter, glyph, matrix);
    else if (glyph.text) advance = drawSystemText(painter, glyph.text, advance, matrix);
    const step =
      (advance ?? 0) * size + text.characterSpacing + (glyph.space ? text.wordSpacing : 0);
    move(painter, font.vertical ? 0 : step * stretch, font.vertical ? step : 0);
  }
  if (!outlines.length) return;
  const { fill, stroke, clip } = modes(text.mode),
    { surface, state } = painter;
  if (fill) surface.fill(outlines, "nonzero", state);
  if (stroke) surface.stroke(outlines, state);
  if (clip) for (const segment of outlines) (painter.textClip ??= []).push(segment);
}
/** Moves the pen in text space. */
function move(painter: Painter, x: number, y: number): void {
  painter.textMatrix = concat([1, 0, 0, 1, x, y], painter.textMatrix);
}
function nextLine(painter: Painter, x: number, y: number): void {
  painter.lineMatrix = concat([1, 0, 0, 1, x, y], painter.lineMatrix);
  painter.textMatrix = painter.lineMatrix;
}
const showOperand = (painter: Painter, operand: PdfObject | undefined) => {
  if (operand?.kind === "string") show(painter, operand.bytes);
};
const showSpaced: Handler = (painter, [list]) => {
  if (list?.kind !== "array") return;
  for (const item of list.items) {
    if (item.kind === "string") {
      show(painter, item.bytes);
      continue;
    }
    const { size, stretch, font } = painter.state.text,
      shift = (-(numberValue(item) ?? 0) / MILLI) * size;
    move(painter, font?.vertical ? 0 : shift * stretch, font?.vertical ? shift : 0);
  }
};
const numeric =
  (run: (painter: Painter, values: readonly number[]) => void): Handler =>
  (painter, operands) =>
    run(painter, operandNumbers(operands));
/** Clips to the glyphs a text object collected. */
function endText(painter: Painter): void {
  const { textClip, canvas } = painter;
  painter.textClip = undefined;
  if (!textClip) return;
  canvas.beginPath();
  replay(canvas, textClip);
  canvas.clip("nonzero");
}

export const TEXT_OPERATORS: readonly (readonly [string, Handler])[] = [
  ["BT", (painter) => void (painter.textMatrix = painter.lineMatrix = IDENTITY)],
  ["ET", endText],
  ["Tc", numeric((painter, [characterSpacing = 0]) => painter.setText({ characterSpacing }))],
  ["Tw", numeric((painter, [wordSpacing = 0]) => painter.setText({ wordSpacing }))],
  ["Tz", numeric((painter, [share = PERCENT]) => painter.setText({ stretch: share / PERCENT }))],
  ["TL", numeric((painter, [leading = 0]) => painter.setText({ leading }))],
  ["Ts", numeric((painter, [rise = 0]) => painter.setText({ rise }))],
  ["Tr", numeric((painter, [mode = 0]) => painter.setText({ mode }))],
  [
    "Tf",
    (painter, operands) => {
      const { scene } = painter,
        fields = fieldsOf(scene.document, painter.resource("Font", fontKey(operands)));
      painter.setText({
        font: fields && scene.font(fields),
        size: operandNumbers(operands)[0] ?? 0,
      });
    },
  ],
  ["Td", numeric((painter, [x = 0, y = 0]) => nextLine(painter, x, y))],
  [
    "TD",
    numeric((painter, [x = 0, y = 0]) => {
      painter.setText({ leading: -y });
      nextLine(painter, x, y);
    }),
  ],
  ["T*", (painter) => nextLine(painter, 0, -painter.state.text.leading)],
  [
    "Tm",
    (painter, operands) => void (painter.textMatrix = painter.lineMatrix = matrixOperand(operands)),
  ],
  ["Tj", (painter, [text]) => showOperand(painter, text)],
  ["TJ", showSpaced],
  [
    "'",
    (painter, [text]) => {
      nextLine(painter, 0, -painter.state.text.leading);
      showOperand(painter, text);
    },
  ],
  [
    '"',
    (painter, operands) => {
      const [wordSpacing = 0, characterSpacing = 0] = operandNumbers(operands);
      painter.setText({ wordSpacing, characterSpacing });
      nextLine(painter, 0, -painter.state.text.leading);
      showOperand(painter, operands.at(-1));
    },
  ],
];
