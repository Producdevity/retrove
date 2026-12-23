import { createRaster, type RasterContext } from "../../graphics/core-graphics/bitmap-context";
import { canvasMatrix } from "../../graphics/core-graphics/tracked-path";
import type { AffineTransform } from "../../graphics/core-graphics/affine";
import { contextObject, type ContextObject } from "../../graphics/core-graphics/quartz-types";
import type { Rect } from "../../graphics/pdf/file/pages";
import { PdfWriter } from "../../graphics/pdf/write/document";
import {
  contextValues,
  documentEncryption,
  documentInfo,
  fileIdentifier,
  pageBoxes,
  type ContextValues,
} from "./document-info";
import type { PdfRuntime } from "./runtime";

const LETTER_WIDTH = 612;
const LETTER_HEIGHT = 792;
export const LETTER: Rect = [0, 0, LETTER_WIDTH, LETTER_HEIGHT];
const NONE: ContextValues = new Map();

/** Where a finished document goes. */
export type PdfTarget = (bytes: Uint8Array) => Promise<unknown>;
interface Drawing {
  readonly writer: PdfWriter;
  readonly values: ContextValues;
  readonly mediaBox: Rect;
  readonly target: PdfTarget;
  /** Whether the origin of the pages is their top left, as UIKit has it. */
  readonly topDown: boolean;
  closed: boolean;
}

/** The graphics contexts that write documents. */
export class PdfContexts {
  private readonly drawings = new WeakMap<ContextObject, Drawing>();
  constructor(private readonly runtime: PdfRuntime) {}

  values(dictionary: number): ContextValues {
    const host = this.runtime.parts?.objects.objc.imageIo;
    return host && dictionary
      ? contextValues(
          host.entries(dictionary),
          (pointer) => host.dataBytes(pointer) ?? host.value(pointer),
        )
      : NONE;
  }
  create(
    target: PdfTarget,
    mediaBox: Rect | undefined,
    dictionary: number,
    topDown: boolean,
  ): number {
    const objects = this.runtime.parts?.objects;
    if (!objects) return 0;
    const values = this.values(dictionary),
      id = fileIdentifier();
    const writer = new PdfWriter({
      info: documentInfo(values, new Date()),
      id,
      encryption: documentEncryption(values, id),
      installed: (family) => objects.objc.fonts?.drawnAs(family),
    });
    const pointer = objects.add(contextObject(blank()));
    const context = objects.context(pointer);
    if (!context) return 0;
    this.drawings.set(context, {
      ...{ writer, values, target, topDown },
      mediaBox: mediaBox ?? LETTER,
      closed: false,
    });
    // What is drawn has smooth edges wherever it is shown.
    Object.defineProperty(context, "antialias", { get: () => true, set: () => undefined });
    context.close = () => this.finish(context);
    return pointer;
  }
  private find(pointer: number): readonly [ContextObject, Drawing] | undefined {
    const context = this.runtime.parts?.objects.context(pointer),
      drawing = context && this.drawings.get(context);
    return drawing && !drawing.closed ? [context, drawing] : undefined;
  }
  /** Starts a page with the boxes of a page dictionary; false when the context has no pages. */
  beginPage(pointer: number, page: ContextValues, mediaBox?: Rect): boolean {
    const found = this.find(pointer);
    if (!found) return false;
    const [context, { writer, values, topDown, ...drawing }] = found;
    const boxes = pageBoxes(page, values, mediaBox ?? drawing.mediaBox),
      recording = writer.beginPage(boxes);
    const [x, y, , height] = boxes.MediaBox;
    this.reset(context, recording.canvas, topDown ? undefined : [1, 0, 0, -1, -x, y + height]);
    context.newLayer = () => recording.layer();
    return true;
  }
  endPage(pointer: number): void {
    const found = this.find(pointer);
    if (!found) return;
    const [context, { writer }] = found;
    writer.endPage();
    this.reset(context, blank(), undefined);
  }
  /** A page starts with a fresh drawing state. */
  private reset(
    context: ContextObject,
    canvas: RasterContext,
    matrix: AffineTransform | undefined,
  ): void {
    if (matrix) canvas.setTransform(...matrix);
    context.canvas = canvas;
    context.base = canvasMatrix(canvas);
    delete context.newLayer;
    context.saves = 0;
    context.path = [];
    context.bounds = null;
    context.clip = null;
    context.clipStack = [];
    context.layers = [];
    context.phase = [0, 0];
    context.phaseStack = [];
  }
  /** The writer of an open document whose page is being drawn. */
  page(pointer: number): PdfWriter | undefined {
    const writer = this.find(pointer)?.[1].writer;
    return writer?.current && writer;
  }
  writer(pointer: number): PdfWriter | undefined {
    return this.find(pointer)?.[1].writer;
  }
  /** The bounds of the page being drawn, or of the pages to come. */
  bounds(pointer: number): Rect | undefined {
    const drawing = this.find(pointer)?.[1];
    return drawing && (drawing.writer.current?.boxes.MediaBox ?? drawing.mediaBox);
  }
  async close(pointer: number): Promise<void> {
    const found = this.find(pointer);
    if (found) await this.finish(found[0]);
  }
  private async finish(context: ContextObject): Promise<void> {
    const drawing = this.drawings.get(context);
    if (!drawing || drawing.closed) return;
    drawing.closed = true;
    const bytes = drawing.writer.finish();
    this.reset(context, blank(), undefined);
    await drawing.target(bytes);
  }
}
/** What is drawn between pages goes nowhere. */
const blank = () => createRaster(1, 1);
