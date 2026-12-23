import { tag } from "../../../audio/files/audio-file-format";
import table from "./pixel-formats.json";

const BITS_PER_BYTE = 8;

/** How the pixels of one plane lie in memory. */
export interface PlaneFormat {
  /** Bytes of the smallest addressable group of pixels. */
  readonly blockBytes: number;
  /** Pixels in that group. */
  readonly blockWidth: number;
  /** Groups a row is padded to a multiple of. */
  readonly rowBlocks: number;
  readonly horizontal: number;
  readonly vertical: number;
}
export interface PixelFormat {
  readonly code: number;
  readonly planes: readonly PlaneFormat[];
  /** Whether the base address points to plane descriptors, as it does for formats with planes. */
  readonly planar: boolean;
}

export interface PlaneEntry {
  readonly bits: number;
  readonly blockWidth?: number;
  readonly rowBlocks?: number;
  readonly subsampling?: number;
  /** Rows per sample when they differ from the columns. */
  readonly vertical?: number;
}
const planeFormat = ({
  bits,
  blockWidth = 1,
  rowBlocks = 1,
  subsampling = 1,
  vertical = subsampling,
}: PlaneEntry): PlaneFormat => ({
  blockBytes: bits / BITS_PER_BYTE,
  blockWidth,
  rowBlocks,
  horizontal: subsampling,
  vertical,
});
function pixelFormat(code: number, planes: readonly PlaneEntry[]): [number, PixelFormat] {
  return [code, { code, planes: planes.map(planeFormat), planar: planes.length > 1 }];
}
/** The formats CVPixelBuffer.h names by a number or a four-character code, by that value. */
const FORMATS = new Map<number, PixelFormat>([
  ...table.numbered.map(({ code, bits }) => pixelFormat(code, [{ bits }])),
  ...Object.entries(table.packed).flatMap(([bits, names]) =>
    names.map((name) => pixelFormat(tag(name), [{ bits: Number(bits) }])),
  ),
  ...Object.entries<readonly PlaneEntry[]>(table.grouped).map(([name, planes]) =>
    pixelFormat(tag(name), planes),
  ),
]);
export const pixelFormatOf = (code: number): PixelFormat | undefined => FORMATS.get(code);
export const pixelFormatCodes = (): number[] => [...FORMATS.keys()];
/** Makes a format that an app describes usable for its buffers. */
export const addPixelFormat = (code: number, planes: readonly PlaneEntry[]): void =>
  void FORMATS.set(...pixelFormat(code, planes));
