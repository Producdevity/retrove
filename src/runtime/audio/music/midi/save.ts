import type { GuestMemory } from "../../../memory/guest-memory";
import { AudioFileError } from "../../files/types";
import { EventType, metaData, noteData, rawData } from "../events";
import type { MusicEvent } from "../events";
import { DEFAULT_RESOLUTION, SequenceType } from "../sequence";
import type { Sequence } from "../sequence";
import { MusicStatus } from "../status";
import { tempoOf } from "../tempo-map";
import type { Track } from "../track";
import { HEADER, messageBytes, Meta, MICROSECONDS_PER_MINUTE, Status, TRACK } from "./messages";

const DATA_BITS = 7;
const DATA_MASK = 0x7f;
const STATUS_BIT = 0x80;
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
const SHORT_BYTES = 2;
const WORD_BYTES = 4;
const TEMPO_BYTES = 3;
const MANY_TRACKS = 1;
/** Milliseconds, written as 25 video frames of 40 parts. */
const SecondDivision = { Frames: 25, Parts: 40, Ticks: 1000 } as const;

const bigEndian = (value: number, bytes: number): number[] =>
  Array.from(
    { length: bytes },
    (_, index) => (value >>> ((bytes - 1 - index) * BYTE_BITS)) & BYTE_MASK,
  );
const letters = (text: string): number[] => [...new TextEncoder().encode(text)];
const chunk = (name: string, body: readonly number[]): number[] => [
  ...letters(name),
  ...bigEndian(body.length, WORD_BYTES),
  ...body,
];
function variable(value: number): number[] {
  const bytes = [value & DATA_MASK];
  for (let rest = value >>> DATA_BITS; rest; rest >>>= DATA_BITS)
    bytes.unshift((rest & DATA_MASK) | STATUS_BIT);
  return bytes;
}
interface Written {
  readonly ticks: number;
  /** Note ends go before the starts at the same time, so that a repeated note is heard. */
  readonly first: boolean;
  readonly bytes: readonly number[];
}
const metaBytes = (kind: number, data: ArrayLike<number>): number[] => [
  ...[Status.Meta, kind],
  ...variable(data.length),
  ...Array.from(data),
];

function written(cpu: GuestMemory, event: MusicEvent, ticks: (time: number) => number): Written[] {
  const data = event.data(cpu),
    one = (bytes: readonly number[]) => [{ ticks: ticks(event.time), first: false, bytes }];
  switch (event.type) {
    case EventType.Note: {
      const { channel, note, velocity, release, duration } = noteData(data);
      return [
        ...one([Status.NoteOn | channel, note, velocity]),
        {
          ticks: Math.max(ticks(event.time) + 1, ticks(event.time + duration)),
          first: true,
          bytes: [Status.NoteOff | channel, note, release],
        },
      ];
    }
    case EventType.Channel:
      return one([...data.subarray(0, 1 + messageBytes(data[0] ?? 0))]);
    case EventType.Raw: {
      const raw = rawData(data),
        exclusive = raw[0] === Status.Exclusive,
        body = exclusive ? raw.subarray(1) : raw;
      return one([exclusive ? Status.Exclusive : Status.Escape, ...variable(body.length), ...body]);
    }
    case EventType.Meta: {
      const { kind, data: body } = metaData(data);
      return kind === Meta.End ? [] : one(metaBytes(kind, body));
    }
    case EventType.Tempo: {
      const period = Math.round(MICROSECONDS_PER_MINUTE / tempoOf(cpu, event));
      return one(metaBytes(Meta.Tempo, bigEndian(period, TEMPO_BYTES)));
    }
    default:
      // User, parameter and preset events have no form in a MIDI file.
      return [];
  }
}

function trackChunk(cpu: GuestMemory, track: Track, resolution: number): number[] {
  const ticks = (time: number) => Math.max(0, Math.round(time * resolution)),
    events = track.events
      .flatMap((event) => written(cpu, event, ticks))
      .sort((left, right) => left.ticks - right.ticks || Number(right.first) - Number(left.first)),
    body: number[] = [];
  let at = 0;
  for (const event of events) {
    for (const byte of [...variable(event.ticks - at), ...event.bytes]) body.push(byte);
    at = event.ticks;
  }
  const end = Math.max(at, ticks(track.length(cpu)));
  body.push(...variable(end - at), ...metaBytes(Meta.End, []));
  return chunk(TRACK, body);
}

/** The sequence as a standard MIDI file of format 1; `resolution` 0 is the sequence's own. */
export function saveMidiFile(cpu: GuestMemory, sequence: Sequence, resolution: number): Uint8Array {
  if (sequence.type === SequenceType.Samples)
    throw new AudioFileError(MusicStatus.InvalidSequenceType);
  const beats = sequence.type === SequenceType.Beats,
    pulses = resolution > 0 ? resolution : sequence.resolution || DEFAULT_RESOLUTION,
    frames = -SecondDivision.Frames & BYTE_MASK;
  const division = beats ? pulses : (frames << BYTE_BITS) | SecondDivision.Parts,
    tracks = sequence.allTracks,
    header = [MANY_TRACKS, tracks.length, division].flatMap((value) =>
      bigEndian(value, SHORT_BYTES),
    );
  return Uint8Array.from([
    ...chunk(HEADER, header),
    ...tracks.flatMap((track) => trackChunk(cpu, track, beats ? pulses : SecondDivision.Ticks)),
  ]);
}
