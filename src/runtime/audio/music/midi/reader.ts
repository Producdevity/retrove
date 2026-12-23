import { bytesView, tag } from "../../files/audio-file-format";
import { AudioFileError, AudioFileStatus } from "../../files/types";
import {
  CHANNEL_MASK,
  CHUNK_BYTES,
  FRAME_DIVISION,
  HEADER,
  HEADER_BYTES,
  KIND_MASK,
  messageBytes,
  Meta,
  Status,
  TRACK,
} from "./messages";

const DIVISION_AT = 4;
const LENGTH_AT = 4;
const DATA_BITS = 7;
const DATA_MASK = 0x7f;
const STATUS_BIT = 0x80;
const LONGEST_NUMBER = 4;
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
/** 29 stands for the drop-frame rate of NTSC video. */
const DROP_FRAMES = { code: 29, rate: 29.97 } as const;

/** One event of a track chunk; `ticks` count from the start of the track. */
export type FileEvent = { readonly ticks: number } & (
  | { readonly kind: "message"; readonly bytes: readonly number[] }
  | { readonly kind: "raw"; readonly bytes: Uint8Array }
  | { readonly kind: "meta"; readonly type: number; readonly bytes: Uint8Array }
);
export interface FileTrack {
  readonly events: FileEvent[];
  readonly ticks: number;
}
export interface MidiFile {
  readonly format: number;
  /** Ticks in a quarter note, or in a second. */
  readonly division: { readonly per: "beat" | "second"; readonly ticks: number };
  readonly tracks: FileTrack[];
}
const damaged = (): never => {
  throw new AudioFileError(AudioFileStatus.Invalid);
};

class TrackReader {
  #at = 0;
  constructor(private readonly bytes: Uint8Array) {}
  get done(): boolean {
    return this.#at >= this.bytes.length;
  }
  byte(): number {
    return this.bytes[this.#at++] ?? damaged();
  }
  /** Goes back over the byte read last. */
  back(): void {
    this.#at--;
  }
  /** A number of up to four bytes with seven bits each. */
  number(): number {
    let value = 0;
    for (let count = 0; count < LONGEST_NUMBER; count++) {
      const byte = this.byte();
      value = (value << DATA_BITS) | (byte & DATA_MASK);
      if (!(byte & STATUS_BIT)) return value;
    }
    return damaged();
  }
  take(length: number): Uint8Array {
    if (this.#at + length > this.bytes.length) return damaged();
    this.#at += length;
    return this.bytes.slice(this.#at - length, this.#at);
  }
}

function readTrack(bytes: Uint8Array): FileTrack {
  const reader = new TrackReader(bytes),
    events: FileEvent[] = [];
  let ticks = 0,
    running = 0;
  while (!reader.done) {
    ticks += reader.number();
    let status = reader.byte();
    if (status === Status.Meta) {
      const type = reader.byte(),
        data = reader.take(reader.number());
      if (type === Meta.End) break;
      events.push({ ticks, kind: "meta", type, bytes: data });
    } else if (status === Status.Exclusive || status === Status.Escape) {
      const data = reader.take(reader.number());
      // An escape holds bytes to send as they are; a system exclusive message loses its first.
      const whole = status === Status.Exclusive ? Uint8Array.of(status, ...data) : data;
      events.push({ ticks, kind: "raw", bytes: whole });
      running = 0;
    } else {
      if (status & STATUS_BIT) running = status;
      else {
        reader.back();
        status = running;
      }
      if (!status || status >= Status.Exclusive) return damaged();
      const data = [...reader.take(messageBytes(status))];
      events.push({ ticks, kind: "message", bytes: [status, ...data] });
    }
  }
  return { events, ticks };
}

function readDivision(value: number): MidiFile["division"] {
  if (!value) return damaged();
  if (!(value & FRAME_DIVISION)) return { per: "beat", ticks: value };
  const code = BYTE_MASK + 1 - (value >> BYTE_BITS),
    rate = code === DROP_FRAMES.code ? DROP_FRAMES.rate : code;
  return { per: "second", ticks: rate * (value & BYTE_MASK) };
}

/** Reads a standard MIDI file of format 0 or 1; the tracks of format 2 are read like those of 1. */
export function readMidiFile(bytes: Uint8Array): MidiFile {
  const view = bytesView(bytes);
  if (bytes.length < CHUNK_BYTES + HEADER_BYTES || view.getUint32(0) !== tag(HEADER))
    return damaged();
  const format = view.getUint16(CHUNK_BYTES),
    division = readDivision(view.getUint16(CHUNK_BYTES + DIVISION_AT)),
    tracks: FileTrack[] = [];
  let at = CHUNK_BYTES + view.getUint32(LENGTH_AT);
  while (at + CHUNK_BYTES <= bytes.length) {
    const start = at + CHUNK_BYTES,
      end = Math.min(bytes.length, start + view.getUint32(at + LENGTH_AT));
    // Chunks of other kinds are to be ignored.
    if (view.getUint32(at) === tag(TRACK)) tracks.push(readTrack(bytes.subarray(start, end)));
    at = end;
  }
  return tracks.length ? { format, division, tracks } : damaged();
}

export const channelOf = (event: FileEvent): number | undefined =>
  event.kind === "message" ? (event.bytes[0] ?? 0) & CHANNEL_MASK : undefined;
export const kindOf = (bytes: readonly number[]): number => (bytes[0] ?? 0) & KIND_MASK;
