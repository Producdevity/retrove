import { expect, test } from "vite-plus/test";
import { boxAt, boxesIn } from "../../../../audio/files/packets/mp4-boxes";
import { MovieFile } from "./movie-file";
import type { MovieKind } from "./movie-file";
import { aacEntry, pcmEntry } from "./sound-entry";

const PACKETS = 3;
const shape = { rate: 44_100, channels: 2 };
const hex = (bytes: Uint8Array | undefined): string =>
  bytes ? Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("") : "nothing";
const code = (text: string): string => hex(new TextEncoder().encode(text));

/** The sample tables of a file with one track. */
async function tables(kind: MovieKind, description: Uint8Array): Promise<Uint8Array> {
  const movie = new MovieFile(kind, 600),
    track = movie.addTrack({ handler: "soun", timescale: shape.rate });
  track.describe(description);
  for (let packet = 0; packet < PACKETS; packet++)
    track.add({
      data: Uint8Array.of(packet),
      count: 1,
      bytes: 1,
      duration: 1024,
      shift: 0,
      key: true,
      description: 0,
    });
  const file = new Uint8Array(await movie.finish("").arrayBuffer()),
    found = boxAt(file, "moov", "trak", "mdia", "minf", "stbl");
  if (!found) throw new Error("The file has no sample tables");
  return found;
}
const entry = (found: Uint8Array): Uint8Array | undefined => boxAt(found, "stsd")?.subarray(8);
const aac = aacEntry(shape, Uint8Array.of(0x12, 0x10));

test("a QuickTime file describes AAC in the way Apple reads it", async () => {
  const found = entry(await tables("movie", aac)),
    [box, ...others] = boxesIn(found ?? new Uint8Array());
  expect(others).toEqual([]);
  expect(box?.name).toBe("mp4a");
  // The data reference; version 1; channels, 16 bits, compression -2; the rate; the packets.
  expect(hex(box?.body.subarray(0, 44))).toBe(
    "0000000000000001" +
      "0001000000000000" +
      "00020010fffe0000ac440000" +
      "00000400000000000000000000000002",
  );
  const [wave, ...rest] = boxesIn(box?.body.subarray(44) ?? new Uint8Array());
  expect(rest).toEqual([]);
  expect(wave?.name).toBe("wave");
  const parts = boxesIn(wave?.body ?? new Uint8Array());
  expect(parts.map(({ name }) => name)).toEqual(["frma", "mp4a", "esds", "\0\0\0\0"]);
  expect(parts.map(({ body }) => hex(body))).toEqual([
    code("mp4a"),
    "00000000",
    hex(boxAt(aac.subarray(36), "esds")),
    "",
  ]);
});
test.each(["mpeg4", "audio", "phone"] as const)("a %s file keeps the plain entry", async (kind) => {
  expect(hex(entry(await tables(kind, aac)))).toBe(hex(aac));
});
test.each(["movie", "mpeg4", "audio"] as const)(
  "AAC in a %s file says that packets need the one before",
  async (kind) => {
    const found = await tables(kind, aac);
    expect(hex(boxAt(found, "sgpd"))).toBe(`01000000${code("roll")}0000000200000001ffff`);
    expect(hex(boxAt(found, "sbgp"))).toBe(`00000000${code("roll")}000000010000000300000001`);
  },
);
test("uncompressed sound has no such group and keeps its entry", async () => {
  const found = await tables("movie", pcmEntry(shape));
  expect(hex(entry(found))).toBe(hex(pcmEntry(shape)));
  expect([boxAt(found, "sgpd"), boxAt(found, "sbgp")]).toEqual([undefined, undefined]);
});
