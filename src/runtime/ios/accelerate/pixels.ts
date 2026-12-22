import { WORD_BYTES } from "../abi/scalars";
import { read32, type GuestMemory } from "../../memory/guest-memory";

/** vImage_Error. */
export const ImageError = {
  None: 0,
  RegionLargerThanInput: -21766,
  InvalidKernelSize: -21767,
  InvalidEdgeStyle: -21768,
  InvalidOffsetX: -21769,
  InvalidOffsetY: -21770,
  NullPointer: -21772,
  InvalidParameter: -21773,
  UnknownFlag: -21775,
} as const;
/** vImage_Flags. */
export const ImageFlag = {
  LeaveAlphaUnchanged: 1,
  CopyInPlace: 2,
  BackgroundColorFill: 4,
  EdgeExtend: 8,
  DoNotTile: 16,
  TruncateKernel: 64,
  GetTempBufferSize: 128,
} as const;
/** Four bytes to a pixel. */
export const CHANNELS = 4;
/** Word offsets in vImage_Buffer. */
const Field = { Data: 0, Height: 1, Width: 2, RowBytes: 3 } as const;

export interface ImageBuffer {
  readonly data: number;
  readonly height: number;
  readonly width: number;
  readonly rowBytes: number;
}
export function readBuffer(memory: GuestMemory, address: number): ImageBuffer | undefined {
  if (!address) return undefined;
  const field = (index: number) => read32(memory, address + index * WORD_BYTES);
  const buffer = {
    data: field(Field.Data),
    height: field(Field.Height),
    width: field(Field.Width),
    rowBytes: field(Field.RowBytes),
  };
  return buffer.data ? buffer : undefined;
}
/** The first `width` pixels of each of the first `height` rows, without the padding of the rows. */
export function readPixels(
  memory: GuestMemory,
  { data, rowBytes }: ImageBuffer,
  width: number,
  height: number,
): Uint8Array {
  const line = width * CHANNELS,
    pixels = new Uint8Array(line * height);
  for (let y = 0; y < height; y++) pixels.set(memory.read(data + y * rowBytes, line), y * line);
  return pixels;
}
export function writePixels(
  memory: GuestMemory,
  { data, rowBytes, width, height }: ImageBuffer,
  pixels: Uint8Array,
): void {
  const line = width * CHANNELS;
  for (let y = 0; y < height; y++)
    memory.write(data + y * rowBytes, pixels.subarray(y * line, (y + 1) * line));
}
