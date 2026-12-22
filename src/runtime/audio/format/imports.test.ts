import { expect, test } from "vite-plus/test";
import { tag } from "../files/audio-file-format";
import { audioFormatImports } from "./imports";

const SPECIFIER = 0x100;
const SIZE = 0x40;
const OUTPUT = 0x800;
const STEREO = 0x650002;
const QUADRAPHONIC = 0x6c0004;
const MPEG_5_1_A = 0x790006;

function fixture() {
  const bytes = new Uint8Array(0x1000),
    view = new DataView(bytes.buffer);
  const cpu = {
    read: (at: number, length: number) => bytes.slice(at, at + length),
    write: (at: number, data: Uint8Array) => bytes.set(data, at),
  };
  const api = audioFormatImports(cpu);
  const words = (at: number, values: number[]) =>
    values.forEach((value, index) => view.setUint32(at + index * 4, value, true));
  const call = (name: string, args: number[]) => api[name]?.((index) => args[index] ?? 0);
  return {
    view,
    words,
    describe: (at: number, rate: number, fields: number[]) => {
      view.setFloat64(at, rate, true);
      words(at + 8, fields);
    },
    size: (id: string, length: number) => [
      call("_AudioFormatGetPropertyInfo", [tag(id), length, SPECIFIER, SIZE]),
      view.getUint32(SIZE, true),
    ],
    get: (id: string, length: number, capacity = 512): number | number[] => {
      view.setUint32(SIZE, capacity, true);
      const status = call("_AudioFormatGetProperty", [
        tag(id),
        length,
        length ? SPECIFIER : 0,
        SIZE,
        OUTPUT,
      ]);
      if (status) return Number(status);
      return Array.from({ length: view.getUint32(SIZE, true) / 4 }, (_, index) =>
        view.getUint32(OUTPUT + index * 4, true),
      );
    },
  };
}

test("format info fills in packet sizes from the format ID", () => {
  const { describe, get, view, size } = fixture();
  describe(OUTPUT, 22050, [tag("ima4"), 0, 0, 0, 0, 2]);
  expect(get("fmti", 0)).toEqual(expect.arrayContaining([tag("ima4"), 68, 64]));
  expect(view.getFloat64(OUTPUT, true)).toBe(22050);
  describe(OUTPUT, 44100, [tag("lpcm"), 12, 0, 0, 0, 2, 16]);
  expect(get("fmti", 0)).toEqual(expect.arrayContaining([4, 1, 4, 2, 16]));
  describe(OUTPUT, 22050, [tag(".mp3"), 0, 0, 0, 0, 1]);
  expect(get("fmti", 0)).toContain(576);
  describe(OUTPUT, 22050, [tag("QDM2")]);
  expect(get("fmti", 0)).toBe(tag("fmt?"));
  expect(get("fmti", 0, 39)).toBe(tag("!siz"));
  expect(size("fmti", 0)).toEqual([0, 40]);
});

test("only formats with packets of varying size are VBR and externally framed", () => {
  const { describe, get } = fixture();
  for (const [id, expected] of [
    ["aac ", 1],
    [".mp3", 1],
    ["ima4", 0],
    ["lpcm", 0],
  ] as const) {
    describe(SPECIFIER, 44100, [tag(id), 0, 0, 0, 0, 2]);
    expect(get("fvbr", 40)).toEqual([expected]);
    expect(get("fexf", 40)).toEqual([expected]);
  }
  expect(get("fvbr", 8)).toBe(tag("!spc"));
});

test("codec queries report what the runtime can really decode", () => {
  const { describe, words, get, size } = fixture();
  expect(get("acif", 0)).toEqual(["lpcm", "aac ", "aach", ".mp3"].map(tag));
  expect(get("acof", 0)).toEqual([tag("lpcm")]);
  words(SPECIFIER, [tag("aac ")]);
  expect(size("aven", 4)).toEqual([0, 0]);
  expect(get("avde", 4)).toEqual(["adec", "aac ", "appl"].map(tag));
  expect(get("cryp", 4)).toEqual([0]);
  words(SPECIFIER, [tag("alac")]);
  expect(get("avde", 4)).toEqual([]);
  describe(SPECIFIER, 44100, [tag("alac"), 0, 0, 4096, 0, 2]);
  expect(get("fpfl", 44)).toBe(tag("fmt?"));
  describe(SPECIFIER + 44, 44100, [tag("lpcm"), 12, 4, 1, 4, 2, 16]);
  expect(get("fpfl", 88)).toEqual([1]);
  describe(SPECIFIER + 44, 44100, [tag("aac "), 0, 0, 1024, 0, 2]);
  expect(get("fpfl", 88)).toEqual([1]);
  const list = get("flst", 40);
  expect(list).toHaveLength(11);
  expect(list).toContain(STEREO);
});

test("the format list of an AAC stream comes from its magic cookie", () => {
  const { describe, words, view, get } = fixture(),
    cookie = 0x300;
  // AudioSpecificConfig: SBR at 44.1 kHz over a stereo AAC-LC core at 22.05 kHz.
  [0x2b, 0x92, 0x08].forEach((byte, index) => view.setUint8(cookie + index, byte));
  describe(SPECIFIER, 0, [tag("aac ")]);
  words(SPECIFIER + 40, [cookie, 3]);
  const list = get("flst", 48);
  if (typeof list === "number") throw new Error("no list");
  expect(list).toHaveLength(22);
  expect([list[2], list[5], list[7]]).toEqual([tag("aach"), 2048, 2]);
  expect([list[13], list[16], list[18]]).toEqual([tag("aac "), 1024, 2]);
});

test("channel layouts convert between tags, bitmaps and descriptions", () => {
  const { words, get } = fixture();
  words(SPECIFIER, [MPEG_5_1_A, 0, 0]);
  expect(get("nchm", 12)).toEqual([6]);
  expect(get("bmtg", 4)).toEqual([0x3f]);
  const layout = get("cmpl", 4);
  if (typeof layout === "number") throw new Error("no layout");
  expect(layout.slice(0, 3)).toEqual([0, 0, 6]);
  expect([3, 8, 13, 18, 23, 28].map((at) => layout[at])).toEqual([1, 2, 3, 4, 5, 6]);
  words(SPECIFIER, layout);
  expect(get("cmpt", layout.length * 4)).toEqual([MPEG_5_1_A]);
  expect(get("nchm", layout.length * 4)).toEqual([6]);
  expect(get("nchm", 40)).toBe(tag("!spc"));
  words(SPECIFIER, [0x10000, 0x33, 0]);
  expect(get("cmpt", 12)).toEqual([QUADRAPHONIC]);
  words(SPECIFIER, [3]);
  const pair = get("cmpb", 4);
  expect(pair).toHaveLength(13);
  words(SPECIFIER, [0x760005]);
  expect(get("bmtg", 4)).toBe(tag("!fmt"));
});

test("the size of an ID3 tag includes its header", () => {
  const { view, get } = fixture();
  [0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 2, 1].forEach((byte, index) =>
    view.setUint8(SPECIFIER + index, byte),
  );
  expect(get("id3s", 10)).toEqual([267]);
  expect(get("id3s", 9)).toBe(tag("!spc"));
  expect(get("zzzz", 0)).toBe(tag("prop"));
});
