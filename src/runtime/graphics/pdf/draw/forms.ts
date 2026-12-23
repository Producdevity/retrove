import { drawRasterImage, type RasterContext } from "../../core-graphics/bitmap-context";
import { tintedMask } from "../../core-graphics/image-masks";
import { canvasMatrix } from "../../core-graphics/tracked-path";
import { Fields, fieldsOf, NULL, type PdfStream } from "../file/objects";
import { BLACK, colorSpace, cssColor, GRAY } from "./color-spaces";
import { createFunctions, matrixOf } from "./functions";
import { operandName, type Handler, type Painter } from "./painter";
import { paintShading } from "./shadings";
import { Surface } from "./surface";
import { INITIAL_STATE, type GraphicsState } from "./state";

const COLOR_MAXIMUM = 255;
const CHANNELS = 4;
const ALPHA = 3;
/** The weights of red, green and blue in the luminosity of a mask. */
const Luminosity = { Red: 0.3, Green: 0.59, Blue: 0.11 } as const;

export function clipBox(canvas: RasterContext, box: readonly number[] | undefined): void {
  const [left, bottom, right, top] = box ?? [];
  if (left === undefined || bottom === undefined || right === undefined || top === undefined)
    return;
  canvas.beginPath();
  canvas.rect(left, bottom, right - left, top - bottom);
  canvas.clip();
}
/** Draws the content of a form on `canvas`, whose transform is the one at the form's use. */
export function drawForm(
  painter: Painter,
  form: PdfStream,
  canvas: RasterContext,
  state: GraphicsState,
): void {
  const { scene, resources } = painter,
    fields = new Fields(scene.document, form.dictionary);
  canvas.save();
  canvas.transform(...matrixOf(scene.document, fields.get("Matrix")));
  clipBox(canvas, fields.numbers("BBox"));
  painter.nested(scene.streamOperations(form), {
    state,
    surface: new Surface(canvas),
    resources: fields.fields("Resources") ?? resources,
  });
  canvas.restore();
}
function form(painter: Painter, stream: PdfStream, fields: Fields): void {
  const { state, surface, canvas } = painter;
  const group = fields.fields("Group")?.name("S") === "Transparency";
  const plain = state.fillAlpha === 1 && !state.blend && !state.mask;
  if (!group || plain) {
    drawForm(painter, stream, canvas, state);
    return;
  }
  surface.grouped(state.fillAlpha, state, (layer) =>
    drawForm(painter, stream, layer, {
      ...state,
      fillAlpha: 1,
      strokeAlpha: 1,
      blend: undefined,
      mask: undefined,
    }),
  );
}
export function drawImage(painter: Painter, stream: PdfStream): void {
  const { scene, state, surface } = painter,
    image = scene.image(stream);
  if (!image) return;
  const place = (canvas: RasterContext, picture = image) => {
    const [a, b, c, d] = canvasMatrix(canvas);
    canvas.imageSmoothingEnabled = true;
    if (Math.hypot(a, b) < image.width || Math.hypot(c, d) < image.height)
      canvas.imageSmoothingQuality = "high";
    drawRasterImage(canvas, picture, 0, 0, 1, 1);
  };
  if (!image.isMask) surface.direct(state.fillAlpha, state, place);
  else if (state.fill.pattern) surface.shape(state.fill, state.fillAlpha, state, place);
  else
    surface.direct(state.fillAlpha, state, (canvas) =>
      place(canvas, tintedMask(cssColor(state.fill.color), image)),
    );
}

/** Draws the group of a soft mask and turns it into the alpha of a surface. */
export function softMask(painter: Painter, mask: Fields | undefined): RasterContext | undefined {
  const stream = mask?.stream("G");
  if (!mask || !stream) return undefined;
  const { scene, surface, resources } = painter,
    { document } = scene;
  const luminous = mask.name("S") !== "Alpha",
    transfer = mask.get("TR"),
    convert =
      transfer.kind === "name" || transfer.kind === "null"
        ? undefined
        : createFunctions(document, transfer);
  const layer = surface.layer(),
    { width, height } = layer.canvas;
  if (luminous) {
    const group = fieldsOf(document, stream)?.fields("Group"),
      space = colorSpace(document, resources, group?.entry("CS") ?? NULL) ?? GRAY,
      backdrop = mask.numbers("BC");
    layer.save();
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.fillStyle = cssColor(backdrop ? space.rgb(backdrop) : BLACK);
    layer.fillRect(0, 0, width, height);
    layer.restore();
  }
  drawForm(painter, stream, layer, INITIAL_STATE);
  if (!luminous && !convert) return layer;
  const pixels = layer.getImageData(0, 0, width, height),
    { data } = pixels;
  for (let at = 0; at < data.length; at += CHANNELS) {
    const share = luminous
      ? ((data[at] ?? 0) * Luminosity.Red +
          (data[at + 1] ?? 0) * Luminosity.Green +
          (data[at + ALPHA - 1] ?? 0) * Luminosity.Blue) /
        COLOR_MAXIMUM
      : (data[at + ALPHA] ?? 0) / COLOR_MAXIMUM;
    data[at + ALPHA] = (convert?.([share])[0] ?? share) * COLOR_MAXIMUM;
  }
  layer.putImageData(pixels, 0, 0);
  return layer;
}

export const OBJECT_OPERATORS: readonly (readonly [string, Handler])[] = [
  [
    "Do",
    (painter, operands) => {
      const { scene, resources } = painter,
        name = operandName(operands) ?? "",
        stream = resources.fields("XObject")?.stream(name);
      if (!stream) return;
      const fields = new Fields(scene.document, stream.dictionary);
      if (fields.name("Subtype") === "Image") drawImage(painter, stream);
      else form(painter, stream, fields);
    },
  ],
  [
    "EI",
    (painter, [image]) => {
      if (image?.kind === "stream") drawImage(painter, image);
    },
  ],
  [
    "sh",
    (painter, operands) => {
      const { scene, resources, state, surface } = painter,
        shading = painter.resource("Shading", operandName(operands) ?? "");
      if (shading)
        surface.direct(state.fillAlpha, state, (canvas) =>
          paintShading(canvas, scene.document, shading, resources, false),
        );
    },
  ],
];
