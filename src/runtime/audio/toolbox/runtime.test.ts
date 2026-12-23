import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { fetchShipped } from "../../cxx/library/shipped-files";
import { openIPA } from "../../ios/package/ipa";
import { assemble, openExecutable, release, type Linked } from "../../ios/runtime/assemble";
import type { Resources } from "../../ios/runtime/guest-imports";
import { GuestReport } from "../../ios/runtime/guest-report";
import { resolveOptions } from "../../ios/runtime/options";
import { RunState } from "../../ios/runtime/run-state";
import { readString, read32 } from "../../memory/guest-memory";
import { tag } from "../files/audio-file-format";
import { double, single } from "./testing/test-host";

const SMOKE = new URL("../../../../tests/fixtures/smoke.ipa", import.meta.url);
const STACK_POINTER = 13;
const UTF8 = 0x08000100;
const run: { state: RunState; resources: Resources; linked: Linked | undefined } = {
  state: new RunState(),
  resources: {},
  linked: undefined,
};

beforeEach(async () => {
  vi.stubGlobal("fetch", fetchShipped);
  const options = resolveOptions({}),
    ipa = await openIPA(new Blob([await readFile(SMOKE)]));
  Object.assign(run, { state: new RunState(), resources: {} });
  const report = new GuestReport(run.state, options.report, options.diagnostic),
    executable = await openExecutable(ipa, options, report);
  const linked = await assemble(ipa, options, report, executable, run.resources),
    { cpu, runner } = linked.context;
  runner.begin(linked.startup);
  cpu.setReg(STACK_POINTER, runner.baseSP);
  run.linked = linked;
});
afterEach(async () => {
  await release(run.state, run.resources);
  vi.unstubAllGlobals();
});

/** Calls the runtime's own functions, with real Core Foundation and files behind them. */
function guest() {
  const { linked } = run;
  if (!linked) throw new Error("no runtime");
  const { cpu, heap, gates } = linked.context;
  const call = async (name: string, ...args: number[]): Promise<number> => {
    const { host } = linked.lookup.find(`_${name}`);
    if (!host) throw new Error(`no function ${name}`);
    return Number((await host((index) => args[index] ?? 0)) ?? 0);
  };
  const bytes = (data: Uint8Array): number => {
    const at = heap.alloc(data.length);
    cpu.write(at, data);
    return at;
  };
  const words = (...values: number[]) =>
    bytes(new Uint8Array(Uint32Array.from(values, (value) => value >>> 0).buffer));
  const text = (value: string) => bytes(new TextEncoder().encode(`${value}\0`));
  const out = async (name: string, ...args: number[]) => {
    const at = words(0, 0);
    expect(await call(name, ...args, at), name).toBe(0);
    return read32(cpu, at);
  };
  const string = async (object: number) => {
    const at = heap.alloc(200);
    expect(await call("CFStringGetCString", object, at, 200, UTF8)).toBe(1);
    return readString(cpu, at);
  };
  const constant = (name: string) => {
    const { address } = linked.lookup.find(`_${name}`);
    if (!address) throw new Error(`no constant ${name}`);
    return read32(cpu, address);
  };
  return { cpu, gates, call, bytes, words, text, out, string, constant };
}

test("file types and components have real strings", async () => {
  const x = guest(),
    data = x.words(0),
    size = x.words(4);
  const wave = x.words(tag("WAVE"));
  expect(await x.call("AudioFileGetGlobalInfo", tag("fext"), 4, wave, size, data)).toBe(0);
  const extensions = read32(x.cpu, data);
  expect(await x.call("CFArrayGetCount", extensions)).toBe(1);
  expect(await x.string(await x.call("CFArrayGetValueAtIndex", extensions, 0))).toBe("wav");
  const name = await x.out("AudioComponentCopyName", tag("rioc"));
  expect(await x.string(name)).toBe("Apple: AURemoteIO");
  expect(x.constant("kAudioComponentRegistrationsChangedNotification")).not.toBe(0);
});

test("a listener gets its callback from the run loop of its thread", async () => {
  const x = guest(),
    heard: number[][] = [];
  const proc = x.gates.hostGate({ name: "listener", library: "test" }, (a) => {
    heard.push([a(0), a(1), read32(x.cpu, a(2) + 4), a(3)]);
  });
  const description = x.words(tag("aumx"), tag("mcmx"), tag("appl"), 0, 0),
    component = await x.call("AudioComponentFindNext", 0, description),
    mixer = await x.out("AudioComponentInstanceNew", component),
    listener = await x.out("AUListenerCreate", proc, 5, 0, 0, single(0)),
    pan = x.words(mixer, 2, 1, 0);
  expect(await x.call("AUListenerAddParameter", listener, 6, pan)).toBe(0);
  expect(await x.call("AUParameterSet", 0, 0, pan, single(0.5), 0)).toBe(0);
  const mode = x.constant("kCFRunLoopDefaultMode");
  await x.call("CFRunLoopRunInMode", mode, ...double(0.05), 0);
  expect(heard).toEqual([[5, 6, 2, single(0.5)]]);
  expect(await x.call("AUListenerDispose", listener)).toBe(0);
});

test("a sequence is saved as real data and its information is a dictionary", async () => {
  const x = guest(),
    sequence = await x.out("NewMusicSequence"),
    track = await x.out("MusicSequenceNewTrack", sequence),
    tempo = await x.out("MusicSequenceGetTempoTrack", sequence);
  await x.call("MusicTrackNewExtendedTempoEvent", tempo, ...double(0), ...double(90));
  const note = x.words(0x00643c00, single(1));
  expect(await x.call("MusicTrackNewMIDINoteEvent", track, ...double(1), note)).toBe(0);
  const data = await x.out("MusicSequenceFileCreateData", sequence, tag("midi"), 0, 0),
    copy = await x.out("NewMusicSequence");
  expect(await x.call("MusicSequenceFileLoadData", copy, data, 0, 0)).toBe(0);
  expect(await x.out("MusicSequenceGetTrackCount", copy)).toBe(1);
  const dictionary = await x.call("MusicSequenceGetInfoDictionary", copy),
    key = await x.call("CFStringCreateWithCString", 0, x.text("tempo"), UTF8);
  expect(await x.string(await x.call("CFDictionaryGetValue", dictionary, key))).toBe("90");
  await x.call("CAShow", copy);
  expect(await x.call("DisposeMusicSequence", copy)).toBe(0);
});
