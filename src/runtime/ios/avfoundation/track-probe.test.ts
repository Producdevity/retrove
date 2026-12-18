import { expect, test } from "vite-plus/test";
import { movieFile } from "./mp4-fixture";
import { parseMovieTracks, probeTracks } from "./track-probe";

test("a movie box lists each track with its handler, size, duration and frame rate", async () => {
  const [video, audio] = await probeTracks(new Blob([movieFile()]));
  expect(video).toMatchObject({
    id: 1,
    mediaType: "vide",
    enabled: true,
    width: 640,
    height: 360,
    timescale: 600,
    duration: 10,
    frameRate: 30,
    dataBytes: 300000,
    language: "eng",
    transform: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
  });
  expect(audio).toMatchObject({
    id: 2,
    mediaType: "soun",
    width: 0,
    timescale: 44100,
    dataBytes: 0,
  });
});

test("a rotated video track reports its display matrix", async () => {
  const [video] = await probeTracks(new Blob([movieFile(true)]));
  expect(video?.transform).toEqual({ a: 0, b: 1, c: -1, d: 0, tx: 0, ty: 0 });
});

test("a file without a movie box has no tracks", async () => {
  expect(await probeTracks(new Blob([new Uint8Array(32)]))).toEqual([]);
  expect(parseMovieTracks(new ArrayBuffer(4))).toEqual([]);
});

test("a truncated movie box does not throw", () => {
  const bytes = movieFile();
  expect(() => parseMovieTracks(bytes.slice(0, 120).buffer)).not.toThrow();
});
