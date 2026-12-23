import { box, halves, words } from "../container/writing/boxes";

const RESOLUTION = 0x480000;
const NAME_BYTES = 32;
const COLOR_DEPTH = 24;
const NO_PALETTE = 0xffff;

/** A visual sample description with the boxes that follow its fixed part. */
export function visualEntry(
  code: string,
  { width, height }: { readonly width: number; readonly height: number },
  ...boxes: readonly Uint8Array[]
): Uint8Array {
  return box(
    code,
    halves(0, 0, 0, 1),
    words(0, 0, 0, 0),
    halves(width, height),
    words(RESOLUTION, RESOLUTION, 0),
    halves(1),
    new Uint8Array(NAME_BYTES),
    halves(COLOR_DEPTH, NO_PALETTE),
    ...boxes,
  );
}
