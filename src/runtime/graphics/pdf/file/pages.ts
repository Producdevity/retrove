import {
  applyToPoint,
  applyToRect,
  concat,
  type AffineTransform,
} from "../../core-graphics/affine";
import type { PdfDocument } from "./document";
import { joined } from "./join";
import { emptyDictionary, Fields, fieldsOf, type PdfDictionary, type PdfObject } from "./objects";

export type Rect = readonly [x: number, y: number, width: number, height: number];
/** CGPDFBox values, in order. */
export const BOXES = ["MediaBox", "CropBox", "BleedBox", "TrimBox", "ArtBox"] as const;
export type BoxName = (typeof BOXES)[number];
const INHERITED = ["Resources", "MediaBox", "CropBox", "Rotate"];
const MAX_PAGES = 0x1_0000;
const MAX_LEVELS = 64;
const LETTER_WIDTH = 612;
const LETTER_HEIGHT = 792;
const LETTER: Rect = [0, 0, LETTER_WIDTH, LETTER_HEIGHT];
const QUARTER_TURNS = 4;
const QUARTER_DEGREES = 90;
const HALF = 0.5;
const SPACE = Uint8Array.of("\n".charCodeAt(0));

/** Clockwise quarter turns as transforms of a y-up plane. */
const TURNS: readonly AffineTransform[] = [
  [1, 0, 0, 1, 0, 0],
  [0, -1, 1, 0, 0, 0],
  [-1, 0, 0, -1, 0, 0],
  [0, 1, -1, 0, 0, 0],
];

function intersection(first: Rect, second: Rect): Rect | undefined {
  const x = Math.max(first[0], second[0]),
    y = Math.max(first[1], second[1]);
  const [, , firstWidth, firstHeight] = first,
    [, , secondWidth, secondHeight] = second;
  const width = Math.min(first[0] + firstWidth, second[0] + secondWidth) - x,
    height = Math.min(first[1] + firstHeight, second[1] + secondHeight) - y;
  return width > 0 && height > 0 ? [x, y, width, height] : undefined;
}

export class PdfPage {
  constructor(
    readonly document: PdfDocument,
    readonly number: number,
    readonly dictionary: PdfDictionary,
    private readonly inherited: ReadonlyMap<string, PdfObject>,
  ) {}
  private get fields(): Fields {
    return new Fields(this.document, this.dictionary);
  }
  private attribute(name: string): PdfObject {
    const own = this.fields.get(name);
    return own.kind === "null" ? this.document.resolve(this.inherited.get(name)) : own;
  }
  private ownBox(name: BoxName): Rect | undefined {
    const values = new Fields(this.document, {
      kind: "dictionary",
      entries: new Map([[name, this.attribute(name)]]),
    }).numbers(name);
    const [x = 0, y = 0, right = 0, top = 0] = values ?? [];
    if (right === x || top === y) return undefined;
    return [Math.min(x, right), Math.min(y, top), Math.abs(right - x), Math.abs(top - y)];
  }
  /** A page box; the ones a page leaves out follow the crop box, and that the media box. */
  box(name: BoxName): Rect {
    const own = this.ownBox(name);
    if (own || name === "MediaBox") return own ?? LETTER;
    return this.box(name === "CropBox" ? "MediaBox" : "CropBox");
  }
  /** How far the page is turned clockwise: 0, 90, 180 or 270. */
  get rotation(): number {
    const value = this.attribute("Rotate");
    const degrees = value.kind === "integer" || value.kind === "real" ? value.value : 0;
    const turns = Math.round(degrees / QUARTER_DEGREES) % QUARTER_TURNS;
    return ((turns + QUARTER_TURNS) % QUARTER_TURNS) * QUARTER_DEGREES;
  }
  get resources(): Fields {
    return (
      fieldsOf(this.document, this.attribute("Resources")) ??
      new Fields(this.document, emptyDictionary())
    );
  }
  /** The streams that hold the page's drawing, which count as one. */
  get streams(): PdfObject[] {
    const contents = this.fields.get("Contents");
    if (contents.kind === "stream") return [contents];
    return (this.fields.array("Contents") ?? []).filter(({ kind }) => kind === "stream");
  }
  get contents(): Uint8Array {
    return joined(
      this.streams.flatMap((stream) => {
        const data = stream.kind === "stream" ? this.document.data(stream) : undefined;
        return data?.format === "raw" ? [data.bytes, SPACE] : [];
      }),
    );
  }
  /** Fits a box of the page into `rect` as CGPDFPageGetDrawingTransform does, never enlarging it. */
  drawingTransform(
    name: BoxName,
    rect: Rect,
    rotation: number,
    keepAspect: boolean,
  ): AffineTransform {
    const media = this.box("MediaBox"),
      box = intersection(this.box(name), media) ?? media;
    const turns = Math.round((this.rotation + rotation) / QUARTER_DEGREES) % QUARTER_TURNS;
    const turn = TURNS[(turns + QUARTER_TURNS) % QUARTER_TURNS] ?? TURNS[0];
    if (!turn) return [1, 0, 0, 1, 0, 0];
    const [x, y, width, height] = applyToRect(turn, box);
    const [left, bottom, wide, high] = rect;
    const acrossX = Math.min(1, wide / width),
      acrossY = Math.min(1, high / height),
      both = Math.min(acrossX, acrossY);
    const scale: AffineTransform = keepAspect
      ? [both, 0, 0, both, 0, 0]
      : [acrossX, 0, 0, acrossY, 0, 0];
    const scaled = concat(turn, scale);
    const center = applyToPoint(scale, x + width * HALF, y + height * HALF);
    return concat(scaled, [
      1,
      0,
      0,
      1,
      left + wide * HALF - center[0],
      bottom + high * HALF - center[1],
    ]);
  }
}

/** Walks the page tree; loops and damaged branches are left out. */
export function collectPages(document: PdfDocument): PdfPage[] {
  const pages: PdfPage[] = [],
    seen = new Set<PdfDictionary>();
  const visit = (
    node: Fields | undefined,
    above: ReadonlyMap<string, PdfObject>,
    level: number,
  ) => {
    if (!node || seen.has(node.dictionary) || level > MAX_LEVELS || pages.length >= MAX_PAGES)
      return;
    seen.add(node.dictionary);
    const kids = node.array("Kids");
    if (!kids) {
      pages.push(new PdfPage(document, pages.length + 1, node.dictionary, above));
      return;
    }
    const inherited = new Map(above);
    for (const name of INHERITED) {
      const value = node.entry(name);
      if (value) inherited.set(name, value);
    }
    for (const kid of kids) visit(fieldsOf(document, kid), inherited, level + 1);
  };
  visit(document.catalog?.fields("Pages"), new Map(), 0);
  return pages;
}
