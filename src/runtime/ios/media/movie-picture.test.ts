import { expect, test } from "vite-plus/test";
import { movieFile } from "../avfoundation/mp4-fixture";
import { readPicture } from "./movie-picture";
import type { MoviePicture } from "./movie-picture";

const IDENTITY = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
async function picture(...args: Parameters<typeof movieFile>): Promise<MoviePicture> {
  const found = await readPicture(new Blob([movieFile(...args)]));
  if (!found) throw new Error("No picture");
  return found;
}

test("a movie file gives the size of its picture", async () => {
  expect(await picture(false, [1279, 720])).toEqual({
    size: { width: 1279, height: 720 },
    frame: { width: 1279, height: 720 },
    transform: IDENTITY,
  });
  expect((await picture(true)).size).toEqual({ width: 360, height: 640 });
});

test("the frames of a movie with stretched pixels are not known", async () => {
  const frame = async (...args: Parameters<typeof movieFile>) => (await picture(...args)).frame;
  const size = { width: 640, height: 352 };
  expect(await frame(false, [640, 352], [640, 352], { aspect: [44, 45] })).toBeUndefined();
  expect(await frame(false, [640, 352], [640, 352], { aspect: [1, 1] })).toEqual(size);
  expect(await frame(false, [1920, 1080], [1920, 1088])).toBeUndefined();
  expect(await frame(false, [641.58, 360], [640, 360])).toBeUndefined();
  expect((await picture(false, [1920, 1080], [1920, 1088])).size).toEqual({
    width: 1920,
    height: 1080,
  });
});

test("the first video track that is on counts, or the first if all are off", async () => {
  const width = async (allDisabled: boolean) =>
    (await picture(false, [1279, 720], [1279, 720], { disabled: [320, 240], allDisabled })).size
      .width;
  expect(await width(false)).toBe(1279);
  expect(await width(true)).toBe(320);
});

test("the matrix of the movie turns the picture after that of its track", async () => {
  const turned = async (track: boolean, matrix: readonly [number, number, number, number]) => {
    const { size, transform } = await picture(track, [640, 360], [640, 360], { matrix });
    const { a, b, c, d } = transform;
    return [size.width, size.height, a, b, c, d].map((value) => value + 0);
  };
  expect(await turned(false, [0, 1, -1, 0])).toEqual([360, 640, 0, 1, -1, 0]);
  expect(await turned(true, [0, 1, -1, 0])).toEqual([640, 360, -1, 0, 0, -1]);
  expect(await turned(true, [-1, 0, 0, 1])).toEqual([360, 640, 0, 1, 1, 0]);
});

test("only the headers are read, not the media or the tables of samples", async () => {
  const table = new Uint8Array(3_000_000);
  const bytes = movieFile();
  const media = new Uint8Array(8);
  new DataView(media.buffer).setUint32(0, media.length + table.length);
  media.set(new TextEncoder().encode("mdat"), 4);
  const file = new Blob([media, table, bytes]);
  let read = 0;
  const slice = file.slice.bind(file);
  file.slice = (start, end, type) => {
    const part = slice(start, end, type);
    read += part.size;
    return part;
  };
  expect((await readPicture(file))?.size).toEqual({ width: 640, height: 360 });
  expect(read).toBeLessThan(8192);
});

test("a file that is no movie, or a damaged one, has no picture", async () => {
  const bytes = movieFile();
  const files = [new Uint8Array(0), new Uint8Array(64), bytes.slice(0, 200)];
  for (const file of files) expect(await readPicture(new Blob([file]))).toBeUndefined();
  for (let at = 0; at < bytes.length; at += 7) {
    const damaged = bytes.slice();
    damaged[at] = 0xff;
    await expect(readPicture(new Blob([damaged]))).resolves.not.toThrow();
  }
});
