export type Size = readonly [width: number, height: number];
export type Rect = readonly [x: number, y: number, width: number, height: number];
/** UIEdgeInsets order. */
export type Insets = readonly [top: number, left: number, bottom: number, right: number];

export const ScrollDirection = { Vertical: 0, Horizontal: 1 } as const;
const EPSILON = 1e-4;
const HALF = 2;

export interface FlowSection {
  readonly inset: Insets;
  readonly lineSpacing: number;
  readonly itemSpacing: number;
  readonly header: Size;
  readonly footer: Size;
  readonly items: readonly Size[];
}
export interface SectionFrames {
  readonly header: Rect | undefined;
  readonly footer: Rect | undefined;
  readonly items: readonly Rect[];
}
export interface FlowResult {
  readonly sections: readonly SectionFrames[];
  readonly content: Size;
}

/** A frame in the flow's own axes: `along` runs within a line, `across` runs from line to line. */
interface Span {
  across: number;
  along: number;
  acrossSize: number;
  alongSize: number;
}

function toRect(vertical: boolean, span: Span): Rect {
  return vertical
    ? [span.along, span.across, span.alongSize, span.acrossSize]
    : [span.across, span.along, span.acrossSize, span.alongSize];
}

function sizes(vertical: boolean, size: Size): readonly [along: number, across: number] {
  return vertical ? [size[0], size[1]] : [size[1], size[0]];
}

/** Splits items into lines that each fit the available length, as UICollectionViewFlowLayout does. */
function lines(items: readonly Size[], vertical: boolean, available: number, spacing: number) {
  const result: number[][] = [];
  let line: number[] = [],
    used = 0;
  items.forEach((size, index) => {
    const [along] = sizes(vertical, size),
      needed = line.length ? used + spacing + along : along;
    if (line.length && needed > available + EPSILON) {
      result.push(line);
      line = [];
      used = 0;
    }
    used = line.length ? used + spacing + along : along;
    line.push(index);
  });
  if (line.length) result.push(line);
  return result;
}

function placeSection(section: FlowSection, vertical: boolean, extent: number, start: number) {
  const [top, left, bottom, right] = section.inset,
    [alongStart, alongEnd, acrossStart, acrossEnd] = vertical
      ? [left, right, top, bottom]
      : [top, bottom, left, right];
  const [, headerAcross] = sizes(vertical, section.header),
    [, footerAcross] = sizes(vertical, section.footer);
  let across = start;
  let header: Rect | undefined;
  if (headerAcross > 0) {
    header = toRect(vertical, { across, along: 0, acrossSize: headerAcross, alongSize: extent });
    across += headerAcross;
  }
  across += acrossStart;
  const available = extent - alongStart - alongEnd,
    rows = lines(section.items, vertical, available, section.itemSpacing),
    frames: Rect[] = new Array<Rect>(section.items.length);
  rows.forEach((row, rowIndex) => {
    const measured = row.map((index) => sizes(vertical, section.items[index] ?? [0, 0])),
      height = Math.max(...measured.map(([, size]) => size)),
      total = measured.reduce((sum, [size]) => sum + size, 0),
      last = rowIndex === rows.length - 1,
      gaps = row.length - 1,
      spacing = !last && gaps > 0 ? (available - total) / gaps : section.itemSpacing;
    let along = alongStart;
    row.forEach((index, position) => {
      const [alongSize, acrossSize] = measured[position] ?? [0, 0];
      frames[index] = toRect(vertical, {
        across: across + (height - acrossSize) / HALF,
        along,
        acrossSize,
        alongSize,
      });
      along += alongSize + spacing;
    });
    across += height + (last ? 0 : section.lineSpacing);
  });
  across += acrossEnd;
  let footer: Rect | undefined;
  if (footerAcross > 0) {
    footer = toRect(vertical, { across, along: 0, acrossSize: footerAcross, alongSize: extent });
    across += footerAcross;
  }
  return { frames: { header, footer, items: frames }, end: across };
}

/** Positions headers, footers and items the way UICollectionViewFlowLayout does. */
export function flow(
  direction: number,
  bounds: Size,
  sections: readonly FlowSection[],
): FlowResult {
  const vertical = direction === ScrollDirection.Vertical,
    extent = vertical ? bounds[0] : bounds[1];
  let end = 0;
  const placed = sections.map((section) => {
    const result = placeSection(section, vertical, extent, end);
    end = result.end;
    return result.frames;
  });
  return { sections: placed, content: vertical ? [extent, end] : [end, extent] };
}
