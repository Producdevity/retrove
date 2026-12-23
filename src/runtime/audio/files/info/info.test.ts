import { expect, test } from "vite-plus/test";
import { toolboxGuest, type ToolboxGuest } from "../../toolbox/testing/test-host";
import { tag } from "../audio-file-format";

const code = (value: number) =>
  String.fromCharCode(value >>> 24, (value >> 16) & 255, (value >> 8) & 255, value & 255);

async function info(x: ToolboxGuest, id: string, ...specifier: number[]) {
  const size = x.words(0),
    given = specifier.length ? x.words(...specifier) : 0,
    bytes = specifier.length * 4;
  const sized = await x.call("AudioFileGetGlobalInfoSize", tag(id), bytes, given, size);
  if (sized) return sized;
  const length = x.word(size),
    data = x.alloc(length);
  expect(await x.call("AudioFileGetGlobalInfo", tag(id), bytes, given, size, data)).toBe(0);
  expect(x.word(size)).toBe(length);
  return Array.from({ length: length / 4 }, (_, index) => x.word(data + index * 4));
}
const codes = async (x: ToolboxGuest, id: string, ...specifier: number[]) => {
  const found = await info(x, id, ...specifier);
  return typeof found === "number" ? found : found.map(code);
};
const object = async (x: ToolboxGuest, id: string, ...specifier: number[]) => {
  const found = await info(x, id, ...specifier);
  return typeof found === "number" ? found : x.cf.value(found[0] ?? 0);
};

test("the types that can be read are more than those that can be written", async () => {
  const x = toolboxGuest();
  expect(await codes(x, "afwf")).toEqual(["AIFF", "AIFC", "WAVE", "caff"]);
  expect(await codes(x, "afrf")).toEqual(["AIFF", "AIFC", "WAVE", "caff", "MPG3", "adts", "m4af"]);
});

test("a type has a name, extensions, formats and other identifiers", async () => {
  const x = toolboxGuest(),
    wave = tag("WAVE");
  expect(await object(x, "ftnm", wave)).toBe("WAVE");
  expect(await object(x, "fext", tag("AIFF"))).toEqual(["aif", "aiff"]);
  expect(await object(x, "futi", tag("MPG3"))).toEqual(["public.mp3"]);
  expect(await codes(x, "fmid", tag("AIFC"))).toEqual(["lpcm", "ima4"]);
  expect(await codes(x, "fhfs", wave)).toEqual(["WAVE"]);
  const all = await object(x, "alxt");
  expect(all).toContain("caf");
  expect(await info(x, "ftnm", tag("none"))).toBe(tag("typ?"));
});

test("types are found by extension, MIME type, UTI and HFS code", async () => {
  const x = toolboxGuest();
  expect(await codes(x, "text", x.cf.make("AIF"))).toEqual(["AIFF", "AIFC"]);
  expect(await codes(x, "tmim", x.cf.make("audio/mpeg"))).toEqual(["MPG3"]);
  expect(await codes(x, "tuti", x.cf.make("public.nothing"))).toEqual([]);
  expect(await codes(x, "thfs", tag("caff"))).toEqual(["caff"]);
});

test("stream descriptions are the ones a file of the type can hold", async () => {
  const x = toolboxGuest(),
    kinds = async (type: string, format: string) => {
      const found = await info(x, "sdid", tag(type), tag(format));
      if (typeof found === "number") return found;
      return Array.from({ length: found.length / 10 }, (_, index) => [
        found[index * 10 + 8],
        found[index * 10 + 3],
      ]);
    };
  expect(await kinds("WAVE", "lpcm")).toEqual([
    [16, 12],
    [24, 12],
    [32, 12],
    [8, 8],
    [32, 9],
    [64, 9],
  ]);
  expect(await kinds("caff", "aac ")).toEqual([[0, 0]]);
  expect(await kinds("WAVE", "aac ")).toBe(tag("fmt?"));
});

test("wrong sizes, properties and pointers are refused", async () => {
  const x = toolboxGuest(),
    size = x.words(3),
    type = x.words(tag("WAVE"));
  const get = (id: string, bytes: number, out: number) =>
    x.call("AudioFileGetGlobalInfo", tag(id), bytes, type, out, x.alloc(4));
  expect(await get("ftnm", 4, size)).toBe(tag("!siz"));
  expect(await get("ftnm", 2, size)).toBe(tag("!siz"));
  expect(await get("zzzz", 4, size)).toBe(tag("pty?"));
  expect(await get("ftnm", 4, 0)).toBe(-50);
});
