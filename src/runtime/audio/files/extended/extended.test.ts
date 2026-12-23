import { expect, test } from "vite-plus/test";
import { FileFunctions } from "../../toolbox/names";
import {
  pcm,
  shorts,
  single,
  toolboxGuest,
  type ToolboxGuest,
} from "../../toolbox/testing/test-host";
import { inspectAudioFile, tag } from "../audio-file";
import type { StreamFormat } from "../audio-file-format";
import { fileFunctions } from "./module";

const UNSUPPORTED = { type: tag("typ?"), format: tag("fmt?") };
const PLANAR = 32;

async function create(
  x: ToolboxGuest,
  type: string,
  format: Partial<StreamFormat>,
  path = "/out",
): Promise<number> {
  return x.out("ExtAudioFileCreateWithURL", x.text(path), tag(type), x.describe(format), 0, 1);
}
const client = (x: ToolboxGuest, file: number, format: Partial<StreamFormat>) =>
  x.call("ExtAudioFileSetProperty", file, tag("cfmt"), 40, x.describe(format));

async function written(x: ToolboxGuest, path = "/out") {
  const disk = x.disk.files.get(path) ?? new Uint8Array(),
    file = await inspectAudioFile(async (at, size) => disk.slice(at, at + size), disk.length);
  return { file, data: await file.read(file.dataAt, file.dataSize) };
}

test("the names that load on demand are what the module has", () => {
  expect(Object.keys(fileFunctions(toolboxGuest().host)).sort()).toEqual([...FileFunctions].sort());
});

test("frames in the file's own format reach a WAVE file, in order", async () => {
  const x = toolboxGuest(),
    file = await create(x, "WAVE", { channels: 2 });
  expect(await x.call("ExtAudioFileWrite", file, 2, x.list(2, shorts(1, 2, 3, 4)))).toBe(0);
  expect(await x.call("ExtAudioFileWriteAsync", file, 1, x.list(2, shorts(5, 6)))).toBe(0);
  expect(await x.call("ExtAudioFileWriteAsync", file, 0, 0)).toBe(0);
  expect(await x.out("ExtAudioFileTell", file)).toBe(3);
  expect(await x.call("ExtAudioFileDispose", file)).toBe(0);
  const { data } = await written(x);
  expect([...new Int16Array(data.buffer)]).toEqual([1, 2, 3, 4, 5, 6]);
  expect(x.disk.open.size).toBe(0);
});

test("a planar float client becomes big-endian 24-bit samples in AIFF", async () => {
  const x = toolboxGuest(),
    file = await create(x, "AIFF", { channels: 2, bits: 24, flags: 14 });
  const planar = { channels: 2, bits: 32, flags: 9 | PLANAR, frameBytes: 4 };
  expect(await client(x, file, planar)).toBe(0);
  const floats = (...values: number[]) => new Uint8Array(Float32Array.from(values).buffer);
  const list = x.list(1, floats(0.5, -1), floats(-0.5, 2));
  expect(await x.call("ExtAudioFileWrite", file, 2, list)).toBe(0);
  await x.call("ExtAudioFileDispose", file);
  const { data } = await written(x);
  expect([...data]).toEqual([0x40, 0, 0, 0xc0, 0, 0, 0x80, 0, 0, 0x7f, 0xff, 0xff]);
});

test("8.24 samples of an audio unit are converted, also when reading", async () => {
  const x = toolboxGuest(),
    fixed = { channels: 1, bits: 32, flags: 12 | PLANAR | (24 << 7), frameBytes: 4 },
    file = await create(x, "caff", {});
  expect(await client(x, file, fixed)).toBe(0);
  const samples = new Uint8Array(Int32Array.of(1 << 23, -(1 << 22)).buffer);
  expect(await x.call("ExtAudioFileWrite", file, 2, x.list(1, samples))).toBe(0);
  await x.call("ExtAudioFileDispose", file);
  expect([...new Int16Array((await written(x)).data.buffer)]).toEqual([16384, -8192]);

  const reader = await x.out("ExtAudioFileOpenURL", x.text("/out"));
  expect(await client(x, reader, fixed)).toBe(0);
  const list = x.list(1, new Uint8Array(8)),
    frames = x.words(2);
  expect(await x.call("ExtAudioFileRead", reader, frames, list)).toBe(0);
  const data = x.word(list + 12);
  expect([x.word(data) | 0, x.word(data + 4) | 0]).toEqual([1 << 23, -(1 << 22)]);
});

test("a client rate and channel count of its own is converted to the file's", async () => {
  const x = toolboxGuest(),
    file = await create(x, "caff", { rate: 44100, channels: 2 });
  expect(await client(x, file, { rate: 22050, channels: 1 })).toBe(0);
  await x.call("ExtAudioFileWrite", file, 3, x.list(1, shorts(0, 100, 200)));
  await x.call("ExtAudioFileDispose", file);
  const data = [...new Int16Array((await written(x)).data.buffer)];
  expect(data).toEqual([0, 0, 50, 50, 100, 100, 150, 150, 200, 200]);
});

test("formats that need an encoder fail as on iOS without one", async () => {
  const x = toolboxGuest(),
    aac = { format: tag("aac "), flags: 0, packetFrames: 1024, frameBytes: 0, bits: 0 };
  const file = await create(x, "caff", aac);
  expect(await client(x, file, {})).toBe(UNSUPPORTED.format);
  expect(await x.call("ExtAudioFileWrite", file, 1, x.list(1, shorts(1)))).toBe(-66563);
  const at = x.words(9),
    make = (type: string) =>
      x.call("ExtAudioFileCreateWithURL", x.text("/m"), tag(type), x.describe(aac), 0, 1, at);
  expect(await make("m4af")).toBe(UNSUPPORTED.type);
  expect(x.word(at)).toBe(0);
});

test("creating refuses an existing file without the erase flag, and bad arguments", async () => {
  const x = toolboxGuest();
  await x.call("ExtAudioFileDispose", await create(x, "WAVE", {}));
  const url = x.text("/out"),
    format = x.describe({}),
    at = x.words(0);
  const make = (flags: number, out = at) =>
    x.call("ExtAudioFileCreateWithURL", url, tag("WAVE"), format, 0, flags, out);
  expect(await make(0)).toBe(tag("prm?"));
  expect(await make(1)).toBe(0);
  expect(await make(1, 0)).toBe(-50);
  const file = x.word(at),
    list = x.list(1, shorts(1));
  expect(await x.call("ExtAudioFileWrite", 77, 1, list)).toBe(-50);
  expect(await x.call("ExtAudioFileWrite", file, 2, list)).toBe(-50);
  expect(await x.call("ExtAudioFileRead", file, x.words(1), list)).toBe(-66565);
});

test("a wrapped AudioFileID is written or read and stays open", async () => {
  const x = toolboxGuest();
  const id = await x.out("AudioFileCreateWithURL", x.text("/w"), tag("caff"), x.describe({}), 1);
  const writer = await x.out("ExtAudioFileWrapAudioFileID", id, 1);
  expect(await x.call("ExtAudioFileWrite", writer, 2, x.list(1, shorts(7, 8)))).toBe(0);
  expect(await x.call("ExtAudioFileDispose", writer)).toBe(0);
  expect(await x.call("AudioFileClose", id)).toBe(0);

  const input = await x.out("AudioFileOpenURL", x.text("/w"), 1, 0),
    reader = await x.out("ExtAudioFileWrapAudioFileID", input, 0),
    list = x.list(1, new Uint8Array(8)),
    frames = x.words(4);
  expect(await x.call("ExtAudioFileRead", reader, frames, list)).toBe(0);
  expect(x.word(frames)).toBe(2);
  expect(x.word(x.word(list + 12))).toBe(7 | (8 << 16));
  expect(await x.call("ExtAudioFileWrite", reader, 1, list)).toBe(-66565);
  await x.call("ExtAudioFileDispose", reader);
  expect(await x.call("AudioFileClose", input)).toBe(0);
  expect(await x.call("ExtAudioFileWrapAudioFileID", input, 0, frames)).toBe(-38);
  const readOnly = await x.out("AudioFileOpenURL", x.text("/w"), 1, 0);
  expect(await x.call("ExtAudioFileWrapAudioFileID", readOnly, 1, frames)).toBe(tag("prm?"));
});

test("float samples keep their bits", async () => {
  const x = toolboxGuest(),
    format = pcm({ bits: 32, flags: 9 }),
    file = await create(x, "WAVE", format);
  await x.call(
    "ExtAudioFileWrite",
    file,
    1,
    x.list(1, new Uint8Array(Float32Array.of(0.1).buffer)),
  );
  await x.call("ExtAudioFileDispose", file);
  expect(new Uint32Array((await written(x)).data.buffer)[0]).toBe(single(0.1));
});
