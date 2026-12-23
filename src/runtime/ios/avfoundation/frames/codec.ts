import { bytesView } from "../../../audio/files/audio-file-format";
import { boxesIn } from "../../../audio/files/packets/mp4-boxes";
import type { MovieTrack } from "../container/movie";
import { matrixFor } from "./yuv";

/** Offsets in a visual sample description, after its box header. */
const Entry = { Width: 24, Height: 26, Boxes: 78 } as const;
const HEXADECIMAL = 16;
const BYTE_DIGITS = 2;
const DECIMAL_DIGITS = 2;
const VERSION_BYTES = 4;
const WORD_BITS = 32;
const BINARY = 2;
const Avc = { Profile: 1, Level: 4 } as const;
const Hevc = { Profile: 1, Compatibility: 2, Constraints: 6, Level: 12 } as const;
const HevcProfile = { SpaceShift: 6, TierBit: 0x20, IdMask: 0x1f } as const;
const Av1 = { Profile: 1, Flags: 2 } as const;
const Av1Bits = {
  ProfileShift: 5,
  LevelMask: 0x1f,
  Tier: 0x80,
  High: 0x40,
  Twelve: 0x20,
} as const;
const Vp9 = { Profile: 0, Level: 1, Depth: 2, DepthShift: 4 } as const;
const Depth = { Plain: "08", High: "10", Twelve: "12" } as const;

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(HEXADECIMAL).padStart(BYTE_DIGITS, "0")).join("");
const decimal = (value: number): string => String(value).padStart(DECIMAL_DIGITS, "0");

/** The boxes that follow the fixed part of a visual sample description. */
export function visualBoxes(track: MovieTrack): ReadonlyMap<string, Uint8Array> {
  return new Map(
    boxesIn(track.description.body.subarray(Entry.Boxes)).map(({ name, body }) => [name, body]),
  );
}
export function visualSize(track: MovieTrack): { width: number; height: number } {
  const { body } = track.description;
  if (body.length < Entry.Boxes) return { width: 0, height: 0 };
  const view = bytesView(body);
  return { width: view.getUint16(Entry.Width), height: view.getUint16(Entry.Height) };
}

function hevcCodec(code: string, record: Uint8Array): string {
  const profile = record[Hevc.Profile] ?? 0,
    space = ["", "A", "B", "C"][profile >> HevcProfile.SpaceShift] ?? "";
  let compatibility = 0;
  const flags = bytesView(record).getUint32(Hevc.Compatibility);
  for (let bit = 0; bit < WORD_BITS; bit++)
    if ((flags >>> bit) & 1) compatibility += BINARY ** (WORD_BITS - 1 - bit);
  const constraints = [...record.subarray(Hevc.Constraints, Hevc.Level)];
  while (constraints.at(-1) === 0) constraints.pop();
  return [
    code,
    `${space}${profile & HevcProfile.IdMask}`,
    compatibility.toString(HEXADECIMAL),
    `${profile & HevcProfile.TierBit ? "H" : "L"}${record[Hevc.Level] ?? 0}`,
    ...constraints.map((byte) => byte.toString(HEXADECIMAL)),
  ].join(".");
}
function av1Codec(record: Uint8Array): string {
  const profile = record[Av1.Profile] ?? 0,
    flags = record[Av1.Flags] ?? 0,
    depth =
      flags & Av1Bits.High ? (flags & Av1Bits.Twelve ? Depth.Twelve : Depth.High) : Depth.Plain;
  return `av01.${profile >> Av1Bits.ProfileShift}.${decimal(profile & Av1Bits.LevelMask)}${flags & Av1Bits.Tier ? "H" : "M"}.${depth}`;
}
function vp9Codec(record: Uint8Array): string {
  const body = record.subarray(VERSION_BYTES),
    depth = (body[Vp9.Depth] ?? 0) >> Vp9.DepthShift;
  return `vp09.${decimal(body[Vp9.Profile] ?? 0)}.${decimal(body[Vp9.Level] ?? 0)}.${decimal(depth)}`;
}

/**
 * Players take small pictures that name no colors for standard definition video, but browsers do
 * not always.
 */
const UNNAMED_COLORS = {
  matrix: "smpte170m",
  primaries: "bt709",
  transfer: "bt709",
  fullRange: false,
} as const;

/** How a WebCodecs decoder is set up for a track, or undefined for a format WebCodecs does not name. */
export function decoderConfig(track: MovieTrack): VideoDecoderConfig | undefined {
  const { name } = track.description,
    boxes = visualBoxes(track),
    { width: codedWidth, height: codedHeight } = visualSize(track),
    plain = !boxes.has("colr") && matrixFor(codedHeight) === "601",
    size = { codedWidth, codedHeight, ...(plain ? { colorSpace: UNNAMED_COLORS } : {}) };
  const avc = boxes.get("avcC"),
    hevc = boxes.get("hvcC"),
    av1 = boxes.get("av1C"),
    vp9 = boxes.get("vpcC");
  if (track.descriptions !== 1) return undefined;
  if (avc)
    return {
      ...size,
      codec: `${name}.${hex(avc.subarray(Avc.Profile, Avc.Level))}`,
      description: avc.slice(),
    };
  if (hevc) return { ...size, codec: hevcCodec(name, hevc), description: hevc.slice() };
  if (av1) return { ...size, codec: av1Codec(av1), description: av1.slice() };
  if (vp9) return { ...size, codec: vp9Codec(vp9) };
  return undefined;
}
