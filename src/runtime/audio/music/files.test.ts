import { expect, test } from "vite-plus/test";
import { tag } from "../files/audio-file-format";
import { double } from "../toolbox/testing/test-host";
import { eventsOf, music, notesOf, Type, type Music } from "./testing/test-host";

const MIDI = tag("midi");
const text = (value: string): number[] => Array.from(value, (letter) => letter.charCodeAt(0));
const chunk = (name: string, ...body: number[]): number[] => [
  ...text(name),
  ...[0, 0, body.length >> 8, body.length & 255],
  ...body,
];
const midi = (format: number, division: number, ...tracks: number[][]): Uint8Array =>
  Uint8Array.from([
    ...chunk("MThd", 0, format, 0, tracks.length, division >> 8, division & 255),
    ...tracks.flatMap((track) => chunk("MTrk", ...track)),
  ]);
const END = [0, 0xff, 0x2f, 0];
const CONDUCTOR = [
  ...[0, 0xff, 0x03, 4, ...text("Song")],
  ...[0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20],
  ...[0, 0xff, 0x58, 4, 3, 2, 24, 8],
  ...[0x83, 0x60, 0xff, 0x51, 3, 0x0f, 0x42, 0x40],
  ...END,
];
/** Two overlapping notes with a running status, a program change and an exclusive message. */
const MELODY = [
  ...[0, 0xc1, 5],
  ...[0, 0x91, 60, 100],
  ...[0x81, 0x70, 64, 90],
  ...[0x81, 0x70, 60, 0],
  ...[0, 0x81, 64, 33],
  ...[0, 0xf0, 2, 1, 0xf7],
  ...[0x83, 0x60, 0xff, 0x2f, 0],
];

async function load(x: Music, bytes: Uint8Array, flags = 0, type = 0) {
  return x.call("MusicSequenceFileLoadData", x.sequence, x.cf.make(bytes), type, flags);
}
const trackAt = (x: Music, index: number) => x.out("MusicSequenceGetIndTrack", x.sequence, index);

test("a file of format 1 fills the tempo track and a track for each part", async () => {
  const x = await music();
  expect(await load(x, midi(1, 480, CONDUCTOR, MELODY))).toBe(0);
  expect(await x.out("MusicSequenceGetTrackCount", x.sequence)).toBe(2);
  expect((await eventsOf(x, x.tempo)).map(({ time, type }) => [time, type])).toEqual([
    [0, Type.Tempo],
    [0, Type.Meta],
    [0, Type.Meta],
    [1, Type.Tempo],
  ]);
  expect(await x.outDouble("MusicSequenceGetSecondsForBeats", x.sequence, ...double(2))).toBe(1.5);
  const track = await trackAt(x, 1),
    events = await eventsOf(x, track);
  expect(events.map(({ time, type }) => [time, type])).toEqual([
    [0, Type.Channel],
    [0, Type.Note],
    [0.5, Type.Note],
    [1, Type.Raw],
  ]);
  expect(events[1]?.data).toEqual([1, 60, 100, 0, 0, 0, 128, 63]);
  expect(events[2]?.data).toEqual([1, 64, 90, 33, 0, 0, 0, 63]);
  expect(events[3]?.data).toEqual([3, 0, 0, 0, 0xf0, 1, 0xf7]);
  const size = x.words(8),
    length = x.words(0, 0);
  await x.call("MusicTrackGetProperty", track, 5, length, size);
  expect(x.view.getFloat64(length, true)).toBe(2);
  const dictionary = await x.call("MusicSequenceGetInfoDictionary", x.sequence);
  expect(x.cf.value(dictionary)).toEqual(
    new Map([
      ["title", "Song"],
      ["tempo", "120"],
      ["time signature", "3/4"],
      ["approximate duration in seconds", "1.5"],
    ]),
  );
});

test("the tracks of a file can be one for each channel", async () => {
  const both = [0, 0x90, 60, 1, 0, 0x91, 61, 1, 0x60, 0x80, 60, 0, 0, 0x81, 61, 0, ...END],
    x = await music();
  await load(x, midi(0, 96, both));
  expect(await notesOf(x, await trackAt(x, 1))).toEqual([
    [0, 60],
    [0, 61],
  ]);
  const y = await music();
  await load(y, midi(0, 96, both), 1);
  expect(await y.out("MusicSequenceGetTrackCount", y.sequence)).toBe(4);
  expect(await notesOf(y, await trackAt(y, 2))).toEqual([[0, 61]]);
});

test("a file timed in video frames makes a sequence of seconds", async () => {
  const x = await music();
  await load(x, midi(0, 0xe728, [0x87, 0x68, 0x90, 60, 1, ...END]));
  expect(await x.out("MusicSequenceGetSequenceType", x.sequence)).toBe(tag("secs"));
  expect(await notesOf(x, await trackAt(x, 1))).toEqual([[1, 60]]);
});

test("what is saved loads again as the same events", async () => {
  const x = await music();
  await x.setTempo(0, 100);
  await x.note(x.track, 0, 60, 1);
  await x.note(x.track, 1, 60, 0.5);
  await x.meta(x.track, 1, 3, 65);
  await x.call("MusicTrackNewMIDIRawDataEvent", x.track, ...double(2), x.words(3, 0xf7_01_f0));
  await x.user(x.track, 3, 1);
  const url = x.text("/song.mid"),
    create = (flags: number) =>
      x.call("MusicSequenceFileCreate", x.sequence, url, MIDI, flags, 960);
  expect(await create(1)).toBe(0);
  expect(await create(0)).toBe(tag("prm?"));
  expect(x.disk.files.get("/song.mid")?.slice(12, 14)).toEqual(Uint8Array.of(3, 192));

  const copy = await x.out("NewMusicSequence");
  expect(await x.call("MusicSequenceFileLoad", copy, url, MIDI, 0)).toBe(0);
  expect(x.disk.open.size).toBe(0);
  const track = await x.out("MusicSequenceGetIndTrack", copy, 0),
    before = await eventsOf(x, x.track);
  expect(await eventsOf(x, track)).toEqual(before.filter(({ type }) => type !== Type.User));
  const tempo = await x.out("MusicSequenceGetTempoTrack", copy);
  expect(await eventsOf(x, tempo)).toEqual(await eventsOf(x, x.tempo));

  const data = await x.out("MusicSequenceFileCreateData", x.sequence, MIDI, 0, 960);
  expect(x.cf.value(data)).toEqual(x.disk.files.get("/song.mid"));
});

test("damaged and missing files and other types fail", async () => {
  const x = await music();
  expect(await load(x, Uint8Array.from(text("no MIDI file at all")))).toBe(tag("dta?"));
  expect(await load(x, midi(0, 96, [0, 0x90, 60]))).toBe(tag("dta?"));
  expect(await load(x, midi(0, 96, [0, 60, 1]))).toBe(tag("dta?"));
  expect(await load(x, midi(0, 96, END), 0, tag("imel"))).toBe(tag("typ?"));
  expect(await x.call("MusicSequenceFileLoad", x.sequence, x.text("/none"), 0, 0)).toBe(-43);
  expect(await x.out("MusicSequenceGetTrackCount", x.sequence)).toBe(1);
});

test("CAShow prints sequences and graphs, and other objects as CFShow does", async () => {
  const lines: string[] = [],
    shown: number[] = [];
  const x = await music({
    _puts: (a) => {
      lines.push(...read(a(0)).split("\n"));
      return 0;
    },
    _CFShow: (a) => {
      shown.push(a(0));
      return 0;
    },
  });
  function read(at: number): string {
    return x.string(at);
  }
  await x.note(x.track, 1, 60);
  await x.call("CAShow", x.sequence);
  expect(lines[0]).toMatch(/^Sequence 0x[0-9a-f]+: 1 tracks, resolution 480$/);
  expect(lines.at(-1)).toBe("    1.000: Note, channel 0, note 60, velocity 100, duration 1");
  const graph = await x.out("NewAUGraph");
  await x.out("AUGraphAddNode", graph, x.description("auou", "rioc"));
  await x.call("CAShow", graph);
  expect(lines.at(-1)).toBe("  node 1: 'auou' 'rioc' 'appl'");
  await x.call("CAShow", 0x600000);
  expect(shown).toEqual([0x600000]);
});
