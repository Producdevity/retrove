import { expect } from "vite-plus/test";
import {
  double,
  fromWords,
  single,
  toolboxGuest,
  type ToolboxGuest,
} from "../../toolbox/testing/test-host";
import type { ToolboxFunctions } from "../../toolbox/host";

export const Type = { ExtendedNote: 1, Tempo: 3, User: 4, Meta: 5, Note: 6, Channel: 7, Raw: 8 };

export interface Found {
  time: number;
  type: number;
  data: number[];
}
/** A sequence with one track, and shorter forms of the calls that tests make most. */
export async function music(extra: ToolboxFunctions = {}) {
  const x = toolboxGuest(extra),
    sequence = await x.out("NewMusicSequence"),
    track = await x.out("MusicSequenceNewTrack", sequence),
    tempo = await x.out("MusicSequenceGetTempoTrack", sequence);
  const note = (to: number, time: number, key: number, duration = 1, velocity = 100, channel = 0) =>
    x.call(
      "MusicTrackNewMIDINoteEvent",
      to,
      ...double(time),
      x.words(channel | (key << 8) | (velocity << 16), single(duration)),
    );
  const user = (to: number, time: number, ...data: number[]) =>
    x.call(
      "MusicTrackNewUserEvent",
      to,
      ...double(time),
      x.bytes(Uint8Array.of(data.length, 0, 0, 0, ...data)),
    );
  const setTempo = (time: number, bpm: number) =>
    x.call("MusicTrackNewExtendedTempoEvent", tempo, ...double(time), ...double(bpm));
  const meta = (to: number, time: number, kind: number, ...data: number[]) =>
    x.call(
      "MusicTrackNewMetaEvent",
      to,
      ...double(time),
      x.bytes(Uint8Array.of(kind, 0, 0, 0, data.length, 0, 0, 0, ...data)),
    );
  return { ...x, sequence, track, tempo, note, user, setTempo, meta };
}
export type Music = Awaited<ReturnType<typeof music>>;

export async function current(x: ToolboxGuest, iterator: number): Promise<Found | number> {
  const at = x.words(0, 0, 0, 0, 0),
    status = await x.call("MusicEventIteratorGetEventInfo", iterator, at, at + 8, at + 12, at + 16);
  if (status) return status;
  const data = [...x.cpu.read(x.word(at + 12), x.word(at + 16))];
  return { time: fromWords(x.word(at), x.word(at + 4)), type: x.word(at + 8), data };
}
/** All events of a track, as an iterator finds them. */
export async function eventsOf(x: ToolboxGuest, track: number): Promise<Found[]> {
  const iterator = await x.out("NewMusicEventIterator", track),
    found: Found[] = [];
  for (let event = await current(x, iterator); typeof event !== "number";) {
    found.push(event);
    expect(await x.call("MusicEventIteratorNextEvent", iterator)).toBe(0);
    event = await current(x, iterator);
  }
  expect(await x.call("DisposeMusicEventIterator", iterator)).toBe(0);
  return found;
}
/** Time and key of each note. */
export const notesOf = async (x: ToolboxGuest, track: number) =>
  (await eventsOf(x, track))
    .filter(({ type }) => type === Type.Note)
    .map(({ time, data }) => [time, data[1]]);
