import type { AffineTransform } from "../../core-graphics/affine";
import { CAPS, JOINS } from "../../core-graphics/context-drawing";
import { rectangle } from "../../core-graphics/path-shapes";
import { replay } from "../../core-graphics/paths";
import { fieldsOf, numberItems, type PdfObject } from "../file/objects";
import { operandName, operandNumbers, type Handler, type Painter } from "./painter";
import { softMaskGroup } from "./prepare";
import { softMask } from "./forms";
import { blendMode } from "./blend";

/** Paints the path the way an operator says, then clips to it when `W` came before. */
function finish(painter: Painter, fill: CanvasFillRule | undefined, stroke: boolean): void {
  const { path, surface, state, canvas } = painter;
  if (path.length) {
    if (fill) surface.fill(path, fill, state);
    if (stroke) surface.stroke(path, state);
  }
  if (painter.pendingClip) {
    canvas.beginPath();
    replay(canvas, path);
    canvas.clip(painter.pendingClip);
    painter.pendingClip = undefined;
  }
  painter.path = [];
}
const numeric =
  (run: (painter: Painter, values: readonly number[]) => void): Handler =>
  (painter, operands) =>
    run(painter, operandNumbers(operands));
const paint =
  (fill: CanvasFillRule | undefined, stroke: boolean, close = false): Handler =>
  (painter) => {
    if (close) painter.path.push({ op: "close" });
    finish(painter, fill, stroke);
  };

export const PATH_OPERATORS: readonly (readonly [string, Handler])[] = [
  ["m", numeric(({ path }, [x = 0, y = 0]) => void path.push({ op: "move", to: [x, y] }))],
  [
    "l",
    numeric(
      ({ path }, [x = 0, y = 0]) =>
        void path.push({ op: path.length ? "line" : "move", to: [x, y] }),
    ),
  ],
  [
    "c",
    numeric(
      ({ path }, [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0]) =>
        void path.push({ op: "curve", first: [a, b], second: [c, d], to: [x, y] }),
    ),
  ],
  [
    "v",
    numeric((painter, [c = 0, d = 0, x = 0, y = 0]) => {
      const first = painter.currentPoint();
      painter.path.push({ op: "curve", first, second: [c, d], to: [x, y] });
    }),
  ],
  [
    "y",
    numeric(
      ({ path }, [a = 0, b = 0, x = 0, y = 0]) =>
        void path.push({ op: "curve", first: [a, b], second: [x, y], to: [x, y] }),
    ),
  ],
  ["h", ({ path }) => void (path.length && path.push({ op: "close" }))],
  [
    "re",
    numeric(
      ({ path }, [x = 0, y = 0, width = 0, height = 0]) =>
        void path.push(...rectangle([x, y, width, height])),
    ),
  ],
  ["S", paint(undefined, true)],
  ["s", paint(undefined, true, true)],
  ["f", paint("nonzero", false)],
  ["F", paint("nonzero", false)],
  ["f*", paint("evenodd", false)],
  ["B", paint("nonzero", true)],
  ["B*", paint("evenodd", true)],
  ["b", paint("nonzero", true, true)],
  ["b*", paint("evenodd", true, true)],
  ["n", paint(undefined, false)],
  ["W", (painter) => void (painter.pendingClip = "nonzero")],
  ["W*", (painter) => void (painter.pendingClip = "evenodd")],
];

function dash(painter: Painter, pattern: readonly number[], phase: number): void {
  const valid = pattern.every((length) => length >= 0) && pattern.some((length) => length > 0);
  painter.canvas.setLineDash(valid ? [...pattern] : []);
  painter.canvas.lineDashOffset = phase;
}
/** The entries of an ExtGState, each with the operator it stands in for. */
function extendedState(painter: Painter, name: string | undefined): void {
  const { document } = painter.scene,
    fields = fieldsOf(document, painter.resource("ExtGState", name ?? ""));
  if (!fields) return;
  const { canvas } = painter;
  const cap = CAPS[fields.number("LC") ?? -1],
    join = JOINS[fields.number("LJ") ?? -1],
    limit = fields.number("ML"),
    width = fields.number("LW");
  if (cap) canvas.lineCap = cap;
  if (join) canvas.lineJoin = join;
  if (limit !== undefined) canvas.miterLimit = limit;
  if (width !== undefined) painter.set({ lineWidth: width });
  const dashes = fields.array("D");
  if (dashes?.[0])
    dash(painter, numberItems(document, dashes[0]) ?? [], operandNumbers(dashes)[0] ?? 0);
  const [font, size] = fields.array("Font") ?? [],
    fontFields = fieldsOf(document, font);
  if (fontFields)
    painter.setText({
      font: painter.scene.font(fontFields),
      size: size ? (operandNumbers([size])[0] ?? 1) : 1,
    });
  const fillAlpha = fields.number("ca"),
    strokeAlpha = fields.number("CA");
  if (fillAlpha !== undefined) painter.set({ fillAlpha });
  if (strokeAlpha !== undefined) painter.set({ strokeAlpha });
  const blend = blendMode(document, fields.entry("BM"));
  if (blend !== undefined) painter.set({ blend: blend === "source-over" ? undefined : blend });
  if (softMaskGroup(fields)) painter.set({ mask: softMask(painter, fields.fields("SMask")) });
  else if (fields.name("SMask")) painter.set({ mask: undefined });
}
export const matrixOperand = (operands: readonly PdfObject[]): AffineTransform => {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = operandNumbers(operands);
  return [a, b, c, d, e, f];
};
export const STATE_OPERATORS: readonly (readonly [string, Handler])[] = [
  ["q", (painter) => painter.save()],
  ["Q", (painter) => painter.restore()],
  ["cm", (painter, operands) => painter.canvas.transform(...matrixOperand(operands))],
  ["w", numeric((painter, [lineWidth = 1]) => painter.set({ lineWidth }))],
  ["J", numeric(({ canvas }, [cap = 0]) => void (canvas.lineCap = CAPS[cap] ?? "butt"))],
  ["j", numeric(({ canvas }, [join = 0]) => void (canvas.lineJoin = JOINS[join] ?? "miter"))],
  ["M", numeric(({ canvas }, [limit = 1]) => void (canvas.miterLimit = limit))],
  [
    "d",
    (painter, operands) => {
      const [pattern] = operands;
      if (pattern)
        dash(
          painter,
          numberItems(painter.scene.document, pattern) ?? [],
          operandNumbers(operands)[0] ?? 0,
        );
    },
  ],
  ["gs", (painter, operands) => extendedState(painter, operandName(operands))],
];
