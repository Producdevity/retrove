import { fourText } from "../../../../audio/files/audio-file-format";
import { box, fullBox, halves, joinBytes, text, words } from "./boxes";

const NAME = "mp4a";
const NAME_AT = 4;
/** Places in a sound description, from the start of its box. */
const Entry = { Version: 16, Compression: 28, Rate: 32, Boxes: 36 } as const;
const VERSION = 1;
/** The compression ID of packets that vary in size. */
const VARIABLE = -2;
const PACKET_FRAMES = 1024;
const SAMPLE_BYTES = 2;
/** An empty box without a name, which ends the list. */
const TERMINATOR = box("\0\0\0\0");

const ROLL = text("roll");
const ROLL_BYTES = 2;
/** A decoder has to start this many packets before the one that is heard. */
const ROLL_DISTANCE = -1;

export const isAac = (description: Uint8Array): boolean => fourText(description, NAME_AT) === NAME;

/**
 * The description of AAC for a QuickTime file. Apple refuses one there that is laid out as in an
 * MPEG-4 file.
 */
export function quickTimeEntry(description: Uint8Array): Uint8Array {
  if (!isAac(description)) return description;
  const part = (from: number, to?: number) => description.subarray(from, to);
  return box(
    NAME,
    part(NAME_AT + NAME.length, Entry.Version),
    halves(VERSION),
    part(Entry.Version + Uint16Array.BYTES_PER_ELEMENT, Entry.Compression),
    halves(VARIABLE),
    part(Entry.Compression + Uint16Array.BYTES_PER_ELEMENT, Entry.Boxes),
    words(PACKET_FRAMES, 0, 0, SAMPLE_BYTES),
    box("wave", box("frma", text(NAME)), box(NAME, words(0)), part(Entry.Boxes), TERMINATOR),
  );
}

/** Says that every packet needs the one before it, without which Apple drops the first sound. */
export const rollGroups = (packets: number): Uint8Array[] => [
  fullBox("sgpd", { version: 1 }, joinBytes([ROLL, words(ROLL_BYTES, 1), halves(ROLL_DISTANCE)])),
  fullBox("sbgp", {}, ROLL, words(1, packets, 1)),
];
