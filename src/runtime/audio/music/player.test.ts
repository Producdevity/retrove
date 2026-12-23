import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { double, fromWords, single } from "../toolbox/testing/test-host";
import type { ToolboxFunctions } from "../toolbox/host";
import { music } from "./testing/test-host";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance"] });
});
afterEach(() => vi.useRealTimers());

async function playing(extra: ToolboxFunctions = {}) {
  const x = await music(extra),
    player = await x.out("NewMusicPlayer"),
    heard: number[][] = [];
  await x.call("MusicPlayerSetSequence", player, x.sequence);
  const proc = x.proc((client = 0, _, track = 0, low = 0, high = 0, data = 0) => {
    heard.push([client, track, fromWords(low, high), x.cpu.read(data + 4, 1)[0] ?? 0]);
  });
  await x.call("MusicSequenceSetUserCallback", x.sequence, proc, 7);
  const pass = async (milliseconds: number) => {
    vi.advanceTimersByTime(milliseconds);
    await x.audio.pump();
  };
  const times = () => heard.splice(0).map(([, , time]) => time);
  const run = (name: string, ...args: number[]) => x.call(`MusicPlayer${name}`, player, ...args);
  return { ...x, player, heard, pass, times, run };
}

test("user events come in time, each once, with the slice they are in", async () => {
  const x = await playing();
  await x.user(x.track, 0, 10);
  await x.user(x.track, 1, 11);
  await x.user(x.track, 4, 12);
  expect(await x.run("Start")).toBe(0);
  expect(await x.run("Start")).toBe(-10852);
  await x.pass(100);
  await x.pass(100);
  expect(x.heard).toEqual([[7, x.track, 0, 10]]);
  await x.pass(400);
  expect(x.heard).toHaveLength(2);
  expect(await x.outDouble("MusicPlayerGetTime", x.player)).toBeCloseTo(1.2);
  expect(await x.run("Stop")).toBe(0);
  await x.pass(5000);
  expect(x.heard).toHaveLength(2);
  expect(await x.run("Stop")).toBe(-10852);
  await x.run("SetTime", ...double(3.9));
  await x.run("Start");
  await x.pass(100);
  expect(x.heard.at(-1)).toEqual([7, x.track, 4, 12]);
});

test("the rate and tempo changes set the pace, and host times agree", async () => {
  const x = await playing();
  await x.setTempo(0, 60);
  await x.setTempo(2, 120);
  await x.run("SetPlayRateScalar", ...double(2));
  expect(await x.outDouble("MusicPlayerGetPlayRateScalar", x.player)).toBe(2);
  expect(await x.run("SetPlayRateScalar", ...double(0))).toBe(-50);
  await x.run("Start");
  await x.pass(2000);
  expect(await x.outDouble("MusicPlayerGetTime", x.player)).toBeCloseTo(6);
  const at = x.words(0, 0);
  await x.run("GetHostTimeForBeats", ...double(8), at);
  const ahead = Number(x.view.getBigUint64(at, true)) / 1e6 - performance.now();
  expect(ahead).toBeCloseTo(500);
  const now = x.words(0, 0);
  await x.run("GetBeatsForHostTime", x.word(at), x.word(at + 4), now);
  expect(x.view.getFloat64(now, true)).toBeCloseTo(8);
  await x.run("Stop");
  expect(await x.run("GetHostTimeForBeats", ...double(8), at)).toBe(-10852);
});

test("tracks loop, start late, and are muted or played alone", async () => {
  const x = await playing(),
    other = await x.out("MusicSequenceNewTrack", x.sequence),
    set = (track: number, id: number, ...words: number[]) =>
      x.call("MusicTrackSetProperty", track, id, x.words(...words), words.length * 4);
  await x.user(x.track, 0, 1);
  await x.user(x.track, 2, 2);
  await set(x.track, 5, ...double(3));
  await set(x.track, 0, ...double(2), 3);
  await set(x.track, 1, ...double(1));
  await x.user(other, 0.5, 3);
  await x.run("Start");
  await x.pass(10_000);
  expect(x.times()).toEqual([0.5, 1, 3, 5, 7]);

  await set(other, 3, 1);
  await x.run("SetTime", ...double(0));
  await x.pass(10_000);
  expect(x.times()).toEqual([0.5]);
  await set(other, 3, 0);
  await set(other, 2, 1);
  await set(x.track, 0, ...double(2), 0);
  await x.run("SetTime", ...double(20));
  await x.pass(2000);
  expect(x.times()).toEqual([21, 23]);
});

test("notes go to the unit of the track's node, with an end after their duration", async () => {
  const sent: number[][] = [],
    x = await playing({
      _MusicDeviceMIDIEvent: (a) => {
        sent.push([a(0), a(1), a(2), a(3)]);
        return 0;
      },
    });
  const graph = await x.out("NewAUGraph"),
    output = await x.out("AUGraphAddNode", graph, x.description("auou", "rioc")),
    node = await x.out("AUGraphAddNode", graph, x.description("aumx", "mcmx"));
  await x.call("AUGraphConnectNodeInput", graph, node, 0, output, 0);
  await x.call("AUGraphOpen", graph);
  const unit = await x.out("AUGraphNodeInfo", graph, node, 0);
  await x.call("MusicSequenceSetAUGraph", x.sequence, graph);
  await x.call("MusicTrackSetDestNode", x.track, node);
  await x.note(x.track, 0, 60, 1, 100, 2);
  await x.note(x.track, 2, 61, 100);
  const change = x.words(0, 1, 0, single(0.25));
  await x.call("MusicTrackNewParameterEvent", x.track, ...double(0), change);
  await x.run("Start");
  await x.pass(100);
  expect(sent.splice(0)).toEqual([[unit, 0x92, 60, 100]]);
  const value = x.words(0);
  await x.call("AudioUnitGetParameter", unit, 0, 1, 0, value);
  expect(x.word(value)).toBe(single(0.25));
  await x.pass(1000);
  expect(sent.splice(0)).toEqual([
    [unit, 0x82, 60, 0],
    [unit, 0x90, 61, 100],
  ]);
  await x.run("Stop");
  expect(sent).toEqual([[unit, 0x80, 61, 0]]);
});

test("without an instrument notes are silent and one warning says so", async () => {
  const x = await playing();
  await x.note(x.track, 0, 60);
  await x.note(x.track, 1, 61);
  await x.user(x.track, 1, 5);
  await x.run("Start");
  await x.pass(1000);
  expect(x.warnings).toHaveLength(1);
  expect(x.times()).toEqual([1]);
  const mixer = await x.unit("aumx", "mcmx");
  expect(await x.call("MusicDeviceMIDIEvent", mixer, 0x90, 60, 100, 0)).toBe(-4);
  expect(await x.call("MusicDeviceStartNote", 0)).toBe(-50);
});

test("a player needs a sequence and loses it when that is disposed of", async () => {
  const x = await playing();
  expect(await x.run("Preroll")).toBe(0);
  await x.run("Start");
  expect(await x.run("SetSequence", 0)).toBe(-10852);
  await x.call("DisposeMusicSequence", x.sequence);
  await x.pass(100);
  const at = x.words(0xff);
  await x.run("IsPlaying", at);
  expect(x.word(at)).toBe(0);
  expect(await x.run("GetSequence", at)).toBe(-10854);
  expect(await x.run("Start")).toBe(-10854);
  expect(await x.call("DisposeMusicPlayer", x.player)).toBe(0);
  expect(x.host.runtime.tasks.size).toBe(0);
});
