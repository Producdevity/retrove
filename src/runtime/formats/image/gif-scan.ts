import { SHORT_BYTES, readUint16, text } from "./bytes";

const HEADER_BYTES = 6;
const SCREEN_BYTES = 7;
const MAX_PIXELS = 0x100_0000;
const Block = { Extension: 0x21, Image: 0x2c, Trailer: 0x3b } as const;
const Extension = { Control: 0xf9, Application: 0xff } as const;
export const Packed = {
  ColorTable: 0x80,
  Interlaced: 0x40,
  SizeMask: 0x07,
  DisposalShift: 2,
  DisposalMask: 7,
  Transparent: 1,
} as const;
const Screen = { Width: 0, Height: 2, Flags: 4 } as const;
const Descriptor = { Left: 0, Top: 2, Width: 4, Height: 6, Flags: 8, Bytes: 9 } as const;
const Control = { Flags: 0, Delay: 1, Transparent: 3, Bytes: 4 } as const;
export const COLOR_ENTRY_BYTES = 3;
const NETSCAPE = "NETSCAPE2.0";
const NETSCAPE_LOOP_FIELD = 1;
const CENTISECONDS = 100;

export interface FrameData {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly interlaced: boolean;
  readonly palette: Uint8Array | undefined;
  readonly codeSize: number;
  readonly data: Uint8Array;
  /** Seconds the file asks to show the frame. */
  readonly delay: number;
  readonly disposal: number;
  readonly transparent: number | undefined;
}
export interface GifScan {
  readonly width: number;
  readonly height: number;
  readonly palette: Uint8Array | undefined;
  /** Zero repeats forever, as in the NETSCAPE extension. */
  readonly loopCount: number;
  readonly frames: readonly FrameData[];
}
const paletteBytes = (packed: number): number =>
  COLOR_ENTRY_BYTES * (1 << ((packed & Packed.SizeMask) + 1));

function subBlocks(bytes: Uint8Array, start: number): { data: Uint8Array; end: number } {
  const parts: Uint8Array[] = [];
  let at = start;
  for (;;) {
    const size = bytes[at] ?? 0;
    at++;
    if (!size) break;
    parts.push(bytes.subarray(at, at + size));
    at += size;
    if (at > bytes.length) break;
  }
  const data = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    data.set(part, offset);
    offset += part.length;
  }
  return { data, end: at };
}

interface Pending {
  readonly delay: number;
  readonly disposal: number;
  readonly transparent: number | undefined;
}
const NO_CONTROL: Pending = { delay: 0, disposal: 0, transparent: undefined };
function pendingControl(data: Uint8Array): Pending {
  const flags = data[Control.Flags] ?? 0;
  return {
    delay: readUint16(data, Control.Delay, true) / CENTISECONDS,
    disposal: (flags >> Packed.DisposalShift) & Packed.DisposalMask,
    transparent: flags & Packed.Transparent ? data[Control.Transparent] : undefined,
  };
}
function readFrame(
  bytes: Uint8Array,
  at: number,
  global: Uint8Array | undefined,
  control: Pending,
): { frame: FrameData; end: number } {
  const descriptor = at + 1;
  const flags = bytes[descriptor + Descriptor.Flags] ?? 0;
  let cursor = descriptor + Descriptor.Bytes;
  let local: Uint8Array | undefined;
  if (flags & Packed.ColorTable) {
    local = bytes.subarray(cursor, cursor + paletteBytes(flags));
    cursor += paletteBytes(flags);
  }
  const { data, end } = subBlocks(bytes, cursor + 1);
  return {
    end,
    frame: {
      left: readUint16(bytes, descriptor + Descriptor.Left, true),
      top: readUint16(bytes, descriptor + Descriptor.Top, true),
      width: readUint16(bytes, descriptor + Descriptor.Width, true),
      height: readUint16(bytes, descriptor + Descriptor.Height, true),
      interlaced: Boolean(flags & Packed.Interlaced),
      palette: local ?? global,
      codeSize: bytes[cursor] ?? 0,
      data,
      ...control,
    },
  };
}
function loopCountOf(bytes: Uint8Array, at: number): number | undefined {
  const nameAt = at + SHORT_BYTES + 1;
  if (text(bytes, nameAt, NETSCAPE.length) !== NETSCAPE) return undefined;
  const loop = subBlocks(bytes, nameAt + NETSCAPE.length);
  return loop.data[0] === NETSCAPE_LOOP_FIELD ? readUint16(loop.data, 1, true) : undefined;
}

/** The logical screen and every frame's compressed data, without decompressing anything. */
export function scanGif(bytes: Uint8Array): GifScan | undefined {
  if (
    !/^GIF8[79]a$/u.test(text(bytes, 0, HEADER_BYTES)) ||
    bytes.length < HEADER_BYTES + SCREEN_BYTES
  )
    return undefined;
  const width = readUint16(bytes, HEADER_BYTES + Screen.Width, true),
    height = readUint16(bytes, HEADER_BYTES + Screen.Height, true);
  const flags = bytes[HEADER_BYTES + Screen.Flags] ?? 0;
  let at = HEADER_BYTES + SCREEN_BYTES;
  let palette: Uint8Array | undefined;
  if (flags & Packed.ColorTable) {
    palette = bytes.subarray(at, at + paletteBytes(flags));
    at += paletteBytes(flags);
  }
  if (!width || !height || width * height > MAX_PIXELS) return undefined;
  const frames: FrameData[] = [];
  let control = NO_CONTROL,
    loopCount = 0;
  while (at < bytes.length && bytes[at] !== Block.Trailer) {
    if (bytes[at] === Block.Extension) {
      const label = bytes[at + 1] ?? 0;
      const { data, end } = subBlocks(bytes, at + SHORT_BYTES);
      if (label === Extension.Control && data.length >= Control.Bytes)
        control = pendingControl(data);
      else if (label === Extension.Application) loopCount = loopCountOf(bytes, at) ?? loopCount;
      at = end;
    } else if (bytes[at] === Block.Image) {
      const read = readFrame(bytes, at, palette, control);
      frames.push(read.frame);
      control = NO_CONTROL;
      at = read.end;
    } else break;
  }
  return { width, height, palette, loopCount, frames };
}
