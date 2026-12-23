import {
  createRaster,
  type RasterContext,
  type RasterImage,
} from "../../core-graphics/bitmap-context";
import { applyToPoint, concat, invert, type AffineTransform } from "../../core-graphics/affine";
import { rectangle } from "../../core-graphics/path-shapes";
import { mapped, replay, type Segment } from "../../core-graphics/paths";
import { pathSegments } from "../../core-graphics/remembered-paths";
import { canvasMatrix, TrackedPath } from "../../core-graphics/tracked-path";
import { blendName } from "../draw/blend";
import { textBytes } from "../file/characters";
import { dictionary, name, numbers } from "./objects";
import { canvasColor, matrixOperator, pathOperators, visiblePart } from "./operators";
import { pathHooks, type Hook } from "./path-hooks";
import { finePicture } from "./picture";
import type { SharedResources } from "./resources";
import type { TextWriter } from "./text";

const TextMode = { Fill: 0, Stroke: 1 } as const;
const CAPS: Readonly<Record<CanvasLineCap, number>> = { butt: 0, round: 1, square: 2 };
const JOINS: Readonly<Record<CanvasLineJoin, number>> = { miter: 0, round: 1, bevel: 2 };
const FILL_RULES: Readonly<Record<CanvasFillRule, string>> = { nonzero: "f", evenodd: "f*" };
const CLIP_RULES: Readonly<Record<CanvasFillRule, string>> = { nonzero: "W n", evenodd: "W* n" };

/** What the recordings of one document share. */
export interface RecordingHost {
  readonly resources: SharedResources;
  readonly text: TextWriter;
  /** The recordings that stand for transparency layers, by their canvas. */
  readonly layers: WeakMap<object, Recording>;
}
type Rule = CanvasFillRule | undefined;

/**
 * Writes what is drawn on `canvas` as the operators of a page. The page itself stays blank and
 * only keeps the drawing state. Coordinates are the pixels of the canvas, one for each point.
 */
export class Recording {
  readonly canvas: RasterContext;
  private readonly tracked: TrackedPath;
  private readonly state: { canvas: RasterContext; path: Segment[]; clip: null };
  private readonly output: string[] = [];
  private depth = 0;

  constructor(
    private readonly host: RecordingHost,
    readonly width: number,
    readonly height: number,
  ) {
    const own = createRaster(Math.ceil(width), Math.ceil(height));
    this.state = { canvas: own, path: [], clip: null };
    this.tracked = new TrackedPath(this.state);
    const hooks = new Map<string | symbol, Hook>(Object.entries(this.hooks()));
    // Pages may be a fraction of a point wide, which canvases cannot be.
    const size = { width, height };
    this.canvas = new Proxy(own, {
      get: (target, key) => {
        if (key === "canvas") return size;
        const hook = hooks.get(key);
        if (hook) return hook;
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function"
          ? (...args: unknown[]): unknown => Reflect.apply(value, target, args)
          : value;
      },
      set: (target, key, value) => Reflect.set(target, key, value),
    });
    host.layers.set(size, this);
  }
  private get own(): RasterContext {
    return this.state.canvas;
  }
  /** The operators so far, with every saved state restored. */
  get content(): Uint8Array {
    return textBytes(`${this.output.join("\n")}${"\nQ".repeat(this.depth)}`);
  }
  /** Another surface like this one, for a transparency layer. */
  layer(): RasterContext {
    return new Recording(this.host, this.width, this.height).canvas;
  }

  private hooks(): Record<string, Hook> {
    const { tracked, own } = this;
    return {
      ...pathHooks(tracked),
      save: () => {
        own.save();
        this.depth++;
        this.output.push("q");
      },
      restore: () => {
        own.restore();
        if (!this.depth) return;
        this.depth--;
        this.output.push("Q");
      },
      clip: (first?: Path2D | CanvasFillRule, second?: CanvasFillRule) =>
        this.clip(...pathArguments(first, second)),
      fill: (first?: Path2D | CanvasFillRule, second?: CanvasFillRule) =>
        this.fill(...pathArguments(first, second)),
      stroke: (path?: Path2D) => this.stroke(path),
      fillRect: (...box: [number, number, number, number]) =>
        this.fillSegments(this.toDevice(rectangle(box)), "nonzero", (canvas) =>
          canvas.fillRect(...box),
        ),
      strokeRect: (...box: [number, number, number, number]) =>
        this.strokeSegments(this.toDevice(rectangle(box)), (canvas) => canvas.strokeRect(...box)),
      // Nothing drawn on a page can be taken away again.
      clearRect: () => undefined,
      putImageData: () => undefined,
      fillText: (text: string, x: number, y: number) => this.text(text, x, y, TextMode.Fill),
      strokeText: (text: string, x: number, y: number) => this.text(text, x, y, TextMode.Stroke),
      drawImage: (source: CanvasImageSource, ...place: number[]) => this.image(source, place),
    };
  }
  private toDevice(segments: readonly Segment[]): Segment[] {
    const matrix = canvasMatrix(this.own);
    return segments.map((segment) =>
      mapped(segment, ([x, y]) => applyToPoint(matrix, x, y), scaleOf(matrix)),
    );
  }
  /** The segments of a path object, or the current path, in canvas pixels. */
  private segments(path: Path2D | undefined): Segment[] {
    return path ? this.toDevice(pathSegments(path) ?? []) : this.state.path;
  }
  private emit(alpha: number, operators: readonly string[]): void {
    const blend = blendName(this.own.globalCompositeOperation) ?? "Normal";
    const state = this.host.resources.state(alpha * this.own.globalAlpha, blend);
    this.output.push(["q", state, ...operators, "Q"].join("\n"));
  }
  private get shadowed(): boolean {
    const { shadowColor, shadowBlur, shadowOffsetX, shadowOffsetY } = this.own;
    return Boolean(
      (shadowBlur || shadowOffsetX || shadowOffsetY) && (canvasColor(shadowColor)?.alpha ?? 1),
    );
  }
  /** Writes operators when the color is plain, and a picture of what `draw` draws otherwise. */
  private paint(
    style: RasterContext["fillStyle"],
    colorOperator: string,
    operators: readonly string[],
    draw: (canvas: RasterContext) => void,
  ): void {
    const color = typeof style === "string" ? canvasColor(style) : undefined;
    if (!color || this.shadowed) this.picture(draw);
    else if (color.alpha)
      this.emit(color.alpha, [`${color.operands} ${colorOperator}`, ...operators]);
  }

  private clip(path: Path2D | undefined, rule: Rule = "nonzero"): void {
    if (path) this.own.clip(path, rule);
    else this.own.clip(rule);
    const operators = pathOperators(this.segments(path));
    // An empty clip hides everything.
    this.output.push(operators || "0 0 0 0 re", CLIP_RULES[rule]);
  }
  private fill(path: Path2D | undefined, rule: Rule = "nonzero"): void {
    const draw = (canvas: RasterContext) =>
      path ? canvas.fill(path, rule) : this.replayed(canvas, () => canvas.fill(rule));
    if (path && !pathSegments(path)) this.picture(draw);
    else this.fillSegments(this.segments(path), rule, draw);
  }
  private stroke(path: Path2D | undefined): void {
    const draw = (canvas: RasterContext) =>
      path ? canvas.stroke(path) : this.replayed(canvas, () => canvas.stroke());
    if (path && !pathSegments(path)) this.picture(draw);
    else this.strokeSegments(this.segments(path), draw);
  }
  /** Runs `draw` with the current path on another canvas. */
  private replayed(canvas: RasterContext, draw: () => void): void {
    const matrix = canvasMatrix(canvas),
      { path } = this.state;
    canvas.setTransform(...concat(invert(canvasMatrix(this.own)), matrix));
    canvas.beginPath();
    replay(canvas, path);
    canvas.setTransform(...matrix);
    draw();
  }
  private fillSegments(
    segments: readonly Segment[],
    rule: CanvasFillRule,
    draw: (canvas: RasterContext) => void,
  ): void {
    if (segments.length)
      this.paint(this.own.fillStyle, "rg", [pathOperators(segments), FILL_RULES[rule]], draw);
  }
  private strokeSegments(
    segments: readonly Segment[],
    draw: (canvas: RasterContext) => void,
  ): void {
    const { own } = this,
      matrix = canvasMatrix(own);
    if (!segments.length || !scaleOf(matrix)) return;
    // The pen is bent by the transform, so the path goes back to where it was given.
    const inverse = invert(matrix),
      path = segments.map((segment) =>
        mapped(segment, ([x, y]) => applyToPoint(inverse, x, y), scaleOf(inverse)),
      );
    const pen = [
      `${own.lineWidth} w ${CAPS[own.lineCap]} J ${JOINS[own.lineJoin]} j`,
      `${Math.max(1, own.miterLimit)} M [${own.getLineDash().join(" ")}] ${own.lineDashOffset} d`,
    ];
    this.paint(
      own.strokeStyle,
      "RG",
      [matrixOperator(matrix), ...pen, pathOperators(path), "S"],
      draw,
    );
  }
  private text(text: string, x: number, y: number, mode: number): void {
    const { own } = this,
      matrix = canvasMatrix(own),
      stroke = mode === TextMode.Stroke;
    if (!text.trim() || !scaleOf(matrix)) return;
    const draw = (canvas: RasterContext) =>
      stroke ? canvas.strokeText(text, x, y) : canvas.fillText(text, x, y);
    const shown = this.host.text.show(own, matrix, [text, x, y], mode);
    if (!shown) return this.picture(draw);
    const pen = stroke ? [`${own.lineWidth * scaleOf(matrix)} w`] : [];
    this.paint(
      stroke ? own.strokeStyle : own.fillStyle,
      stroke ? "RG" : "rg",
      [...pen, shown],
      draw,
    );
  }

  private image(source: CanvasImageSource, place: readonly number[]): void {
    const layer = this.host.layers.get(source),
      size = [Number(Reflect.get(source, "width")), Number(Reflect.get(source, "height"))] as const;
    const box = imagePlace(place, size);
    if (!box) return;
    const [sx, sy, sw, sh, x, y, width, height] = box;
    if (layer) return this.drawLayer(layer, box);
    if (this.shadowed)
      return this.picture((canvas) =>
        canvas.drawImage(source, sx, sy, sw, sh, x, y, width, height),
      );
    const columns = Math.max(1, Math.round(sw)),
      rows = Math.max(1, Math.round(sh)),
      pixels = createRaster(columns, rows);
    pixels.drawImage(source, sx, sy, sw, sh, 0, 0, columns, rows);
    const rgba = pixels.getImageData(0, 0, columns, rows).data;
    this.place({ width: columns, height: rows, rgba }, [width, 0, 0, height, x, y]);
  }
  /** Draws pixels into the unit square of `frame`, which is in user space. */
  private place(image: RasterImage, frame: AffineTransform): void {
    if (!visiblePart(image)) return;
    const { own } = this,
      key = this.host.resources.image(image, own.imageSmoothingEnabled);
    // The first row of an image is at the top of its square.
    const matrix = concat(concat([1, 0, 0, -1, 0, 1], frame), canvasMatrix(own));
    this.emit(1, [matrixOperator(matrix), `/${key} Do`]);
  }
  private drawLayer(layer: Recording, box: ImageBox): void {
    const { resources } = this.host;
    const [sx, sy, sw, sh, x, y, width, height] = box;
    if (!sw || !sh) return;
    const form = resources.file.addStream(layer.content, {
      ...{ Type: name("XObject"), Subtype: name("Form") },
      BBox: numbers([sx, sy, sx + sw, sy + sh]),
      Resources: resources.dictionary,
      Group: dictionary({ S: name("Transparency"), CS: name("DeviceRGB") }),
    });
    const across = width / sw,
      down = height / sh;
    const matrix = concat(
      [across, 0, 0, down, x - sx * across, y - sy * down],
      canvasMatrix(this.own),
    );
    this.emit(1, [matrixOperator(matrix), `/${resources.drawable(form)} Do`]);
  }
  /** Puts what `draw` draws into the page as an image. */
  private picture(draw: (canvas: RasterContext) => void): void {
    const { own, width, height } = this,
      found = finePicture(own, [width, height], draw);
    if (found) this.place(found.image, concat(found.frame, invert(canvasMatrix(own))));
  }
}
const scaleOf = ([a, b, c, d]: AffineTransform) => Math.sqrt(Math.abs(a * d - b * c));
const pathArguments = (
  first: Path2D | CanvasFillRule | undefined,
  second: Rule,
): [Path2D | undefined, Rule] => (typeof first === "string" ? [undefined, first] : [first, second]);

type ImageBox = readonly [number, number, number, number, number, number, number, number];
/** The arguments of drawImage after the image, all eight of them. */
function imagePlace(
  place: readonly number[],
  [width, height]: readonly [number, number],
): ImageBox | undefined {
  const [a = 0, b = 0, c = width, d = height, x, y, across, down] = place;
  if (!(width > 0) || !(height > 0)) return undefined;
  return x === undefined || y === undefined || across === undefined || down === undefined
    ? [0, 0, width, height, a, b, c, d]
    : [a, b, c, d, x, y, across, down];
}
