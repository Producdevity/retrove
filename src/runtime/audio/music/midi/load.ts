import type { GuestMemory } from "../../../memory/guest-memory";
import { bytesView } from "../../files/audio-file-format";
import { channelEvent, metaEvent, noteEvent, rawEvent, tempoEvent } from "../events";
import type { MusicEvent } from "../events";
import type { Sequence } from "../sequence";
import { SequenceType } from "../sequence";
import type { Track } from "../track";
import { CHANNEL_MASK, Meta, MICROSECONDS_PER_MINUTE, Status } from "./messages";
import { channelOf, kindOf, readMidiFile } from "./reader";
import type { FileEvent, FileTrack } from "./reader";

/** kMusicSequenceLoadSMF_ChannelsToTracks. */
const CHANNELS_TO_TRACKS = 1;
const TEMPO_BYTES = 3;
const BYTE_BITS = 8;
const KEY_BITS = 7;
const Message = { First: 1, Second: 2 } as const;
/** Meta events about time, which belong to the tempo track. */
const TIMING: readonly number[] = [
  Meta.Tempo,
  Meta.FrameOffset,
  Meta.TimeSignature,
  Meta.KeySignature,
];

const isTiming = (event: FileEvent): boolean =>
  event.kind === "meta" && TIMING.includes(event.type);

function timingEvent(event: FileEvent, time: number): MusicEvent | undefined {
  if (event.kind !== "meta") return undefined;
  if (event.type !== Meta.Tempo) return metaEvent(time, { kind: event.type, data: event.bytes });
  if (event.bytes.length < TEMPO_BYTES) return undefined;
  const view = bytesView(event.bytes),
    period = (view.getUint16(0) << BYTE_BITS) | view.getUint8(Message.Second);
  return period ? tempoEvent(time, MICROSECONDS_PER_MINUTE / period) : undefined;
}

/** Turns the events of a file track into music events, with a note for each pair of on and off. */
function musicEvents({ events, ticks }: FileTrack, time: (ticks: number) => number): MusicEvent[] {
  const found: MusicEvent[] = [],
    open = new Map<number, { index: number; ticks: number; velocity: number }[]>();
  const close = (key: number, end: number, release: number): void => {
    const started = open.get(key)?.shift();
    if (!started) return;
    found[started.index] = noteEvent(time(started.ticks), {
      channel: key >> KEY_BITS,
      note: key & ((1 << KEY_BITS) - 1),
      velocity: started.velocity,
      release,
      duration: time(end) - time(started.ticks),
    });
  };
  for (const event of events) {
    if (event.kind === "raw") found.push(rawEvent(time(event.ticks), event.bytes));
    else if (event.kind === "meta")
      found.push(metaEvent(time(event.ticks), { kind: event.type, data: event.bytes }));
    else {
      const kind = kindOf(event.bytes),
        [status = 0, first = 0, second = 0] = event.bytes,
        key = ((status & CHANNEL_MASK) << KEY_BITS) | first;
      if (kind === Status.NoteOn && second) {
        const starts = open.get(key) ?? [];
        starts.push({ index: found.length, ticks: event.ticks, velocity: second });
        open.set(key, starts);
        // The note takes this place in the order once its end is known.
        found.push(channelEvent(time(event.ticks), event.bytes));
      } else if (kind === Status.NoteOn || kind === Status.NoteOff)
        close(key, event.ticks, kind === Status.NoteOff ? second : 0);
      else found.push(channelEvent(time(event.ticks), event.bytes));
    }
  }
  // Notes without an end last as long as the track.
  for (const [key, starts] of open)
    for (let count = starts.length; count > 0; count--) close(key, ticks, 0);
  return found;
}

/** One track for each channel in use, and a last one for the events that have no channel. */
function byChannel(tracks: readonly FileTrack[]): FileTrack[] {
  const ticks = Math.max(...tracks.map((track) => track.ticks)),
    events = tracks
      .flatMap((track) => track.events)
      .sort((left, right) => left.ticks - right.ticks),
    channels = [...new Set(events.flatMap((event) => channelOf(event) ?? []))];
  return [
    ...channels
      .sort((left, right) => left - right)
      .map((channel) => ({
        ticks,
        events: events.filter((event) => channelOf(event) === channel),
      })),
    { ticks, events: events.filter((event) => channelOf(event) === undefined) },
  ];
}

/** Adds the contents of a standard MIDI file to `sequence`, and returns the new tracks. */
export function loadMidiFile(
  cpu: GuestMemory,
  sequence: Sequence,
  bytes: Uint8Array,
  flags: number,
): Track[] {
  const file = readMidiFile(bytes),
    { per, ticks: resolution } = file.division,
    time = (ticks: number) => ticks / resolution;
  sequence.type = per === "beat" ? SequenceType.Beats : SequenceType.Seconds;
  if (per === "beat") sequence.resolution = resolution;
  for (const { events } of file.tracks)
    for (const event of events.filter(isTiming)) {
      const timing = timingEvent(event, time(event.ticks));
      if (timing && sequence.tempo.accepts(timing.type)) sequence.tempo.insert(timing);
    }
  const own = file.tracks.map((track) => ({
    ...track,
    events: track.events.filter((event) => !isTiming(event)),
  }));
  // The first track of format 1 is only a tempo track, unless it has something to play.
  const [first] = own,
    conductor =
      file.format > 0 && own.length > 1 && first?.events.every((event) => event.kind === "meta");
  if (conductor && first)
    for (const event of musicEvents(first, time)) sequence.tempo.insert(event);
  const played = conductor ? own.slice(1) : own;
  return (flags & CHANNELS_TO_TRACKS ? byChannel(played) : played).map((source) => {
    const track = sequence.addTrack(),
      end = time(source.ticks);
    track.events = musicEvents(source, time);
    if (end > track.length(cpu)) track.fixedLength = end;
    return track;
  });
}
