import { bytesView } from "../files/audio-file-format";
import layouts from "./channel-layouts.json";

const LayoutTag = { Descriptions: 0, Bitmap: 0x10000 } as const;
const Layout = { Tag: 0, Bitmap: 4, Count: 8, Descriptions: 12 } as const;
const DESCRIPTION_BYTES = 20;
const CHANNEL_MASK = 0xffff;
const WORD_BITS = 32;
/** The highest channel label that has a bit, which is the label minus one. */
const LAST_BIT_LABEL = 18;

/** The channel labels of a standard layout tag. */
export const labelsOfTag = (tag: number): readonly number[] | undefined =>
  layouts.find((layout) => layout.tag === tag)?.labels;

export function labelsOfBitmap(bitmap: number): number[] {
  const labels: number[] = [];
  for (let bit = 0; bit < WORD_BITS; bit++) if ((bitmap >>> bit) & 1) labels.push(bit + 1);
  return labels;
}

/** The bitmap whose channels are `labels`; a bitmap can only hold them in ascending order. */
export function bitmapOf(labels: readonly number[]): number | undefined {
  const ordered = labels.every(
    (label, index) => label > (labels[index - 1] ?? 0) && label <= LAST_BIT_LABEL,
  );
  return ordered ? labels.reduce((bits, label) => bits | (1 << (label - 1)), 0) : undefined;
}

/** An AudioChannelLayout that describes each channel by its label. */
export function describedLayout(labels: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(Layout.Descriptions + labels.length * DESCRIPTION_BYTES),
    view = bytesView(bytes);
  view.setUint32(Layout.Count, labels.length, true);
  labels.forEach((label, index) =>
    view.setUint32(Layout.Descriptions + index * DESCRIPTION_BYTES, label, true),
  );
  return bytes;
}

export interface GuestLayout {
  /** The layout tag, unless the layout uses a bitmap or descriptions. */
  readonly tag?: number;
  readonly channels: number;
  readonly labels?: readonly number[];
}

/** Reads an AudioChannelLayout; undefined when its descriptions do not fit in `bytes`. */
export function readLayout(bytes: Uint8Array): GuestLayout | undefined {
  if (bytes.length < Layout.Descriptions) return undefined;
  const view = bytesView(bytes),
    tag = view.getUint32(Layout.Tag, true);
  if (tag === LayoutTag.Bitmap) {
    const labels = labelsOfBitmap(view.getUint32(Layout.Bitmap, true));
    return { channels: labels.length, labels };
  }
  if (tag !== LayoutTag.Descriptions) return { tag, channels: tag & CHANNEL_MASK };
  const channels = view.getUint32(Layout.Count, true);
  if (bytes.length < Layout.Descriptions + channels * DESCRIPTION_BYTES) return undefined;
  const labels = Array.from({ length: channels }, (_, index) =>
    view.getUint32(Layout.Descriptions + index * DESCRIPTION_BYTES, true),
  );
  return { channels, labels };
}

/** The standard layout tag whose channels are exactly `labels`. */
export const tagOf = (labels: readonly number[]): number | undefined =>
  layouts.find(
    (layout) =>
      layout.labels.length === labels.length &&
      layout.labels.every((label, index) => label === labels[index]),
  )?.tag;
