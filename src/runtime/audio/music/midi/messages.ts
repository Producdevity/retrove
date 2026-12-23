/** Status bytes of MIDI messages and of the events in a standard MIDI file. */
export const Status = {
  NoteOff: 0x80,
  NoteOn: 0x90,
  Program: 0xc0,
  Pressure: 0xd0,
  Bend: 0xe0,
  Exclusive: 0xf0,
  Escape: 0xf7,
  Meta: 0xff,
} as const;
export const KIND_MASK = 0xf0;
export const CHANNEL_MASK = 0x0f;
/** Meta events. */
export const Meta = {
  Copyright: 0x02,
  Name: 0x03,
  End: 0x2f,
  Tempo: 0x51,
  FrameOffset: 0x54,
  TimeSignature: 0x58,
  KeySignature: 0x59,
} as const;
export const HEADER = "MThd";
export const TRACK = "MTrk";
export const CHUNK_BYTES = 8;
export const HEADER_BYTES = 6;
/** Set in a division that counts video frames instead of beats. */
export const FRAME_DIVISION = 0x8000;
export const MICROSECONDS_PER_MINUTE = 60_000_000;

/** Data bytes after the status of a channel message. */
export function messageBytes(status: number): number {
  const kind = status & KIND_MASK;
  return kind === Status.Program || kind === Status.Pressure ? 1 : 1 + 1;
}
