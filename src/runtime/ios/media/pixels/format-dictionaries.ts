import { tag } from "../../../audio/files/audio-file-format";
import { CoreVideoSymbols as Symbols } from "../core-video-symbols";
import { numberIn, textEntries } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import type { PixelFormat, PlaneEntry, PlaneFormat } from "./pixel-formats";

const BITS_PER_BYTE = 8;
const ARGB = 32;
const BLACK_LUMA = 0x10;
const MIDDLE = 0x80;
const OPAQUE = 0xff;
/** The formats with an alpha channel. */
const ALPHA_FORMATS: readonly number[] = [
  ARGB,
  ...["5551", "BGRA", "ABGR", "RGBA", "b32a", "b64a", "v408", "r408"].map(tag),
  ...["y408", "y416", "a2vy", "RGhA", "RGfA"].map(tag),
];
const BLACK_BLOCKS = new Map<number, readonly (readonly number[])[]>([
  [tag("BGRA"), [[0, 0, 0, OPAQUE]]],
  [tag("420v"), [[BLACK_LUMA], [MIDDLE, MIDDLE]]],
  [tag("420f"), [[0], [MIDDLE, MIDDLE]]],
]);
/** What Quartz and OpenGL ES call the format that both can use. */
const DRAWABLE = new Map<number, Record<string, unknown>>([
  [
    tag("BGRA"),
    {
      [Symbols._kCVPixelFormatCGBitmapInfo]: 0x2002,
      [Symbols._kCVPixelFormatCGBitmapContextCompatibility]: true,
      [Symbols._kCVPixelFormatCGImageCompatibility]: true,
      [Symbols._kCVPixelFormatOpenGLESCompatibility]: true,
      [Symbols._kCVPixelFormatOpenGLFormat]: 0x80e1,
      [Symbols._kCVPixelFormatOpenGLInternalFormat]: 0x1908,
      [Symbols._kCVPixelFormatOpenGLType]: 0x1401,
    },
  ],
]);

const planeFields = (plane: PlaneFormat, black: readonly number[] | undefined) => ({
  [Symbols._kCVPixelFormatBitsPerBlock]: plane.blockBytes * BITS_PER_BYTE,
  [Symbols._kCVPixelFormatBlockWidth]: plane.blockWidth,
  [Symbols._kCVPixelFormatBlockHeight]: 1,
  [Symbols._kCVPixelFormatBlockHorizontalAlignment]: plane.rowBlocks,
  [Symbols._kCVPixelFormatHorizontalSubsampling]: plane.horizontal,
  [Symbols._kCVPixelFormatVerticalSubsampling]: plane.vertical,
  ...(black ? { [Symbols._kCVPixelFormatBlackBlock]: Uint8Array.from(black) } : {}),
});

/** The property list that describes a built-in format. */
export function describeFormat({ code, planes, planar }: PixelFormat): Record<string, unknown> {
  const blocks = BLACK_BLOCKS.get(code) ?? [],
    described = planes.map((plane, index) => planeFields(plane, blocks[index]));
  return {
    [Symbols._kCVPixelFormatConstant]: code,
    [Symbols._kCVPixelFormatContainsAlpha]: ALPHA_FORMATS.includes(code),
    ...(planar ? { [Symbols._kCVPixelFormatPlanes]: described } : described[0]),
    ...DRAWABLE.get(code),
  };
}

/** The planes a description lists; undefined when buffers cannot be laid out by it. */
export function describedPlanes(host: MediaHost, description: number): PlaneEntry[] | undefined {
  const list = textEntries(host, description).get(Symbols._kCVPixelFormatPlanes),
    parts = list && host.isKind(list, "NSArray") ? host.items(list) : [description];
  const planes = parts.map((part): PlaneEntry => {
    const entries = textEntries(host, part),
      field = (key: string) => Number(numberIn(host, entries.get(key)) ?? 1);
    return {
      bits: field(Symbols._kCVPixelFormatBitsPerBlock),
      blockWidth: field(Symbols._kCVPixelFormatBlockWidth),
      rowBlocks: field(Symbols._kCVPixelFormatBlockHorizontalAlignment),
      subsampling: field(Symbols._kCVPixelFormatHorizontalSubsampling),
      vertical: field(Symbols._kCVPixelFormatVerticalSubsampling),
    };
  });
  const usable = planes.every(
    ({ bits, ...rest }) =>
      bits % BITS_PER_BYTE === 0 && [bits, ...Object.values(rest)].every((value) => value > 0),
  );
  return usable && planes.length ? planes : undefined;
}
