import { expect, test } from "vite-plus/test";
import { MusicFunctions } from "../toolbox/names";
import { double, single, toolboxGuest } from "../toolbox/testing/test-host";
import { musicFunctions } from "./module";
import { current, eventsOf, music, notesOf, Type } from "./testing/test-host";

test("the names that load on demand are what the module has", () => {
  expect(Object.keys(musicFunctions(toolboxGuest().host)).sort()).toEqual(
    [...MusicFunctions].sort(),
  );
});

test("a sequence keeps its tracks in order, apart from the tempo track", async () => {
  const x = await music(),
    second = await x.out("MusicSequenceNewTrack", x.sequence);
  expect(await x.out("MusicSequenceGetTrackCount", x.sequence)).toBe(2);
  expect(await x.out("MusicSequenceGetIndTrack", x.sequence, 1)).toBe(second);
  expect(await x.out("MusicSequenceGetTrackIndex", x.sequence, second)).toBe(1);
  expect(await x.out("MusicTrackGetSequence", x.tempo)).toBe(x.sequence);
  expect(await x.call("MusicSequenceGetTrackIndex", x.sequence, x.tempo, x.words(0))).toBe(-10858);
  expect(await x.call("MusicSequenceDisposeTrack", x.sequence, x.track)).toBe(0);
  expect(await x.call("MusicSequenceGetIndTrack", x.sequence, 1, x.words(0))).toBe(-10859);
  expect(await x.call("DisposeMusicSequence", x.sequence)).toBe(0);
  expect(await x.call("MusicSequenceNewTrack", x.sequence, x.words(0))).toBe(-50);
  expect(await x.note(second, 0, 60)).toBe(-50);
});

test("events of every kind come back as they were given, by time", async () => {
  const x = await music(),
    add = (name: string, time: number, at: number) =>
      x.call(`MusicTrackNew${name}Event`, x.track, ...double(time), at);
  await x.user(x.track, 5, 1, 2, 3);
  await x.meta(x.track, 4, 3, 65, 66);
  await add("MIDIChannel", 3, x.words(0x07c1));
  await add("MIDIRawData", 2, x.words(3, 0xf7_01_f0));
  await add("Parameter", 1, x.words(1, 2, 3, single(0.5)));
  await add("ExtendedNote", 0.5, x.words(1, 2, single(4), 3, single(60), single(64), single(9)));
  await x.note(x.track, 0, 60, 2);
  const found = await eventsOf(x, x.track);
  expect(found.map(({ time, type, data }) => [time, type, data.length])).toEqual([
    [0, Type.Note, 8],
    [0.5, Type.ExtendedNote, 28],
    [1, 9, 16],
    [2, Type.Raw, 7],
    [3, Type.Channel, 4],
    [4, Type.Meta, 10],
    [5, Type.User, 7],
  ]);
  expect(found[0]?.data.slice(0, 4)).toEqual([0, 60, 100, 0]);
  expect(found[6]?.data).toEqual([3, 0, 0, 0, 1, 2, 3]);
});

test("tempo events belong to the tempo track and notes to the others", async () => {
  const x = await music();
  expect(await x.setTempo(0, 90)).toBe(0);
  expect(await x.note(x.tempo, 0, 60)).toBe(-10853);
  const wrong = [x.track, ...double(0), ...double(90)];
  expect(await x.call("MusicTrackNewExtendedTempoEvent", ...wrong)).toBe(-10853);
  expect(await eventsOf(x, x.tempo)).toMatchObject([{ time: 0, type: Type.Tempo }]);
});

test("a preset is retained for as long as its event exists", async () => {
  const x = await music(),
    preset = x.cf.make("preset");
  await x.call("MusicTrackNewAUPresetEvent", x.track, ...double(0), x.words(0, 0, preset));
  await x.call("MusicTrackMerge", x.track, ...double(0), ...double(1), x.track, ...double(4));
  expect(x.cf.owners(preset)).toBe(3);
  await x.call("DisposeMusicSequence", x.sequence);
  expect(x.cf.owners(preset)).toBe(1);
});

test("an iterator walks, seeks and edits the events it is on", async () => {
  const x = await music();
  for (const [time, key] of [
    [1, 61],
    [2, 62],
    [3, 63],
  ] as const)
    await x.note(x.track, time, key);
  const iterator = await x.out("NewMusicEventIterator", x.track),
    step = (name: string, ...args: number[]) =>
      x.call(`MusicEventIterator${name}`, iterator, ...args);
  const has = async (name: string) => {
    const at = x.words(0xffffff00);
    expect(await step(`Has${name}Event`, at)).toBe(0);
    expect(x.word(at) >>> 8).toBe(0xffffff);
    return x.word(at) & 255;
  };
  expect([await has("Previous"), await has("Current"), await has("Next")]).toEqual([0, 1, 1]);
  expect(await step("PreviousEvent")).toBe(-10856);
  await step("Seek", ...double(1.5));
  expect(await current(x, iterator)).toMatchObject({ time: 2 });
  expect(await step("SetEventTime", ...double(4))).toBe(0);
  expect(await has("Next")).toBe(0);
  expect(await notesOf(x, x.track)).toEqual([
    [1, 61],
    [3, 63],
    [4, 62],
  ]);
  expect(await step("SetEventInfo", Type.Channel, x.words(0x05c0))).toBe(0);
  expect(await current(x, iterator)).toMatchObject({ time: 4, type: Type.Channel });
  expect(await step("SetEventInfo", Type.Tempo, x.words(0, 0))).toBe(-10853);
  expect(await step("NextEvent")).toBe(0);
  expect([await has("Previous"), await has("Current")]).toEqual([1, 0]);
  expect(await step("NextEvent")).toBe(-10857);
  expect(await current(x, iterator)).toBe(-10857);
  await step("Seek", ...double(0));
  expect(await step("DeleteEvent")).toBe(0);
  expect(await current(x, iterator)).toMatchObject({ time: 3 });
});

test("the guest edits an event through the address it got", async () => {
  const x = await music();
  await x.note(x.track, 0, 60);
  const iterator = await x.out("NewMusicEventIterator", x.track),
    at = x.words(0);
  await x.call("MusicEventIteratorGetEventInfo", iterator, 0, 0, at, 0);
  x.cpu.write(x.word(at) + 1, Uint8Array.of(72));
  expect(await notesOf(x, x.track)).toEqual([[0, 72]]);
});

test("parts of a track are moved, cleared, cut, inserted and merged", async () => {
  const x = await music(),
    other = await x.out("MusicSequenceNewTrack", x.sequence);
  for (const time of [0, 1, 2, 3]) await x.note(x.track, time, 60 + time);
  const edit = (name: string, ...times: number[]) =>
    x.call(`MusicTrack${name}`, x.track, ...times.flatMap(double));
  const copy = (name: string, to: number, at: number) =>
    x.call(`MusicTrack${name}`, x.track, ...double(0), ...double(2), to, ...double(at));
  await x.note(other, 0, 40);
  await x.note(other, 1, 41);
  expect(await copy("CopyInsert", other, 1)).toBe(0);
  expect(await notesOf(x, other)).toEqual([
    [0, 40],
    [1, 60],
    [2, 61],
    [3, 41],
  ]);
  expect(await copy("Merge", x.track, 1)).toBe(0);
  expect(await notesOf(x, x.track)).toEqual([
    [0, 60],
    [1, 61],
    [1, 60],
    [2, 62],
    [2, 61],
    [3, 63],
  ]);
  await edit("Cut", 1, 2);
  expect(await notesOf(x, x.track)).toEqual([
    [0, 60],
    [1, 62],
    [1, 61],
    [2, 63],
  ]);
  await edit("Clear", 1, 2);
  await edit("MoveEvents", 0, 1, 5);
  expect(await notesOf(x, x.track)).toEqual([
    [2, 63],
    [5, 60],
  ]);
  expect(await edit("Cut", 2, 1)).toBe(-50);
  expect(await copy("Merge", x.tempo, 0)).toBe(-10853);
  await x.call("MusicSequenceReverse", x.sequence);
  expect(await notesOf(x, x.track)).toEqual([
    [0, 60],
    [3, 63],
  ]);
});

test("track properties have the sizes and values of the headers", async () => {
  const x = await music(),
    size = x.words(12),
    data = x.words(0, 0, 0);
  const get = async (track: number, id: number, room: number) => {
    x.setWord(size, room);
    const status = await x.call("MusicTrackGetProperty", track, id, data, size);
    return status || x.word(size);
  };
  await x.note(x.track, 1, 60, 1.5);
  expect(await get(x.track, 5, 8)).toBe(8);
  expect(x.view.getFloat64(data, true)).toBe(2.5);
  const loop = x.words(...double(2), 3);
  expect(await x.call("MusicTrackSetProperty", x.track, 0, loop, 12)).toBe(0);
  expect(await get(x.track, 0, 12)).toBe(12);
  expect(x.word(data + 8)).toBe(3);
  expect(await x.call("MusicTrackSetProperty", x.track, 2, x.words(1), 1)).toBe(0);
  expect(await get(x.track, 2, 4)).toBe(1);
  expect(await get(x.track, 5, 4)).toBe(-50);
  expect(await get(x.track, 6, 2)).toBe(-50);
  expect(await get(x.tempo, 6, 2)).toBe(2);
  expect(x.word(data) & 0xffff).toBe(480);
  expect(await x.call("MusicTrackSetProperty", x.tempo, 6, x.words(96), 2)).toBe(-50);
});

test("destinations are graph nodes, as there are no MIDI endpoints", async () => {
  const x = await music();
  await x.call("MusicTrackSetDestNode", x.track, 3);
  expect(await x.out("MusicTrackGetDestNode", x.track)).toBe(3);
  expect(await x.call("MusicTrackSetDestMIDIEndpoint", x.track, 5)).toBe(-10842);
  expect(await x.call("MusicTrackGetDestMIDIEndpoint", x.track, x.words(0))).toBe(-10855);
  expect(await x.call("MusicSequenceSetMIDIEndpoint", x.sequence, 5)).toBe(-10842);
  const at = x.words(9);
  expect(await x.call("MusicSequenceGetAUGraph", x.sequence, at)).toBe(-10864);
  expect(x.word(at)).toBe(0);
  await x.call("MusicSequenceSetAUGraph", x.sequence, 4);
  expect(await x.out("MusicSequenceGetAUGraph", x.sequence)).toBe(4);
});
