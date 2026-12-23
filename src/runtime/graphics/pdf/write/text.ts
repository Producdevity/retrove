import type { RasterContext } from "../../core-graphics/bitmap-context";
import { concat, type AffineTransform } from "../../core-graphics/affine";
import type { InstalledFont } from "../../fonts/installed";
import { EmbeddedFont, StandardFont, type Generic, type WrittenFont } from "./fonts";
import { numberText } from "./objects";
import type { SharedResources } from "./resources";

/** `italic 700 12px "Family", serif`, as canvas gives its font back. */
const FONT = /^(?<style>.*?)\s*(?<size>[\d.]+)px(?:\/\S+)?\s+(?<families>.+)$/u;
const BOLD = /\b(?:bold|[6-9]00)\b/u;
const ITALIC = /\b(?:italic|oblique)\b/u;
const PER_EM = 1000;
const PERCENT = 100;
const HALF = 0.5;
const ALIGNED: Readonly<Record<CanvasTextAlign, number>> = {
  start: 0,
  left: 0,
  center: HALF,
  right: 1,
  end: 1,
};
interface CanvasFont {
  /** Everything but the size. */
  readonly key: string;
  readonly style: string;
  readonly size: number;
  readonly families: string;
}
function parseFont(font: string): CanvasFont | undefined {
  const found = FONT.exec(font)?.groups;
  if (!found) return undefined;
  const { style = "", families = "" } = found;
  return { key: `${style} ${families}`, style, families, size: Number(found.size) };
}
const generic = (families: string): Generic =>
  families.endsWith("monospace")
    ? "monospace"
    : /(?:^|[\s,])serif$/u.test(families)
      ? "serif"
      : "sans-serif";

/** Turns the text a canvas draws into the text of a document. */
export class TextWriter {
  private readonly fonts = new Map<string, { readonly font: WrittenFont; readonly name: string }>();
  constructor(
    private readonly resources: SharedResources,
    /** The app's font that canvas knows by this family. */
    private readonly installed: (family: string) => InstalledFont | undefined,
  ) {}
  private open(canvas: RasterContext, { key, style, families }: CanvasFont) {
    let known = this.fonts.get(key);
    if (known) return known;
    const family = families.split(",")[0]?.trim().replaceAll(/["']/gu, "") ?? "",
      installed = this.installed(family),
      { file } = this.resources;
    const measure = (character: string) => {
      canvas.save();
      canvas.font = `${style} ${PER_EM}px ${families}`;
      const { width } = canvas.measureText(character);
      canvas.restore();
      return width;
    };
    const look = {
      generic: generic(families),
      bold: BOLD.test(style),
      italic: ITALIC.test(style),
    };
    const font = installed
      ? new EmbeddedFont(file, installed)
      : new StandardFont(file, look, measure);
    known = { font, name: this.resources.font(font.reference) };
    this.fonts.set(key, known);
    return known;
  }
  /** The operators that show `text`, or undefined when no font can write it. */
  show(
    canvas: RasterContext,
    matrix: AffineTransform,
    [text, x, y]: readonly [string, number, number],
    mode: number,
  ): string | undefined {
    const parsed = parseFont(canvas.font);
    if (!parsed?.size) return undefined;
    const { font, name } = this.open(canvas, parsed),
      coded = font.encode(text);
    if (!coded) return undefined;
    const { width } = canvas.measureText(text),
      own = (coded.width * parsed.size) / PER_EM;
    const place = concat(
      [
        ...([parsed.size, 0, 0, -parsed.size] as const),
        x - width * ALIGNED[canvas.textAlign],
        y + baseline(canvas),
      ],
      matrix,
    );
    const stretch = own ? (width / own) * PERCENT : PERCENT;
    return `BT /${name} 1 Tf ${numberText(stretch)} Tz ${mode} Tr ${place.map(numberText).join(" ")} Tm ${coded.codes} Tj ET`;
  }
  finish(): void {
    for (const { font } of this.fonts.values()) font.finish();
  }
}
/** How far below the given y the letters stand, for a canvas that places text another way. */
function baseline(canvas: RasterContext): number {
  if (canvas.textBaseline === "alphabetic") return 0;
  const here = canvas.measureText("").fontBoundingBoxAscent;
  canvas.save();
  canvas.textBaseline = "alphabetic";
  const above = canvas.measureText("").fontBoundingBoxAscent;
  canvas.restore();
  return above - here;
}
