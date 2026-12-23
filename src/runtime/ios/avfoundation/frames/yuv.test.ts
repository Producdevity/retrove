import { expect, test } from "vite-plus/test";
import { bgraRows, drawnPlanes, PixelCode } from "./pixels";
import { changeRange, interleave } from "./yuv";

const red = Uint8ClampedArray.from({ length: 16 }, (_, at) => [255, 0, 0, 255][at % 4] ?? 0);
const size = { width: 2, height: 2 };

test("RGBA becomes BGRA with padded rows", () => {
  const row = [0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 0, 0];
  expect([...bgraRows(red, size, 12)]).toEqual([...row, ...row]);
});
test("a red picture has the brightness and colors of its matrix in both ranges", () => {
  const video = drawnPlanes(red, { ...size, code: PixelCode.Video, strides: [4, 4] });
  expect(video.matrix).toBe("601");
  expect(video.planes.map((plane) => [...plane])).toEqual([
    [81, 81, 0, 0, 81, 81, 0, 0],
    [90, 240, 0, 0],
  ]);
  const full = drawnPlanes(red, { ...size, code: PixelCode.Full, strides: [2, 2] });
  expect(full.planes.map((plane) => [...plane])).toEqual([
    [76, 76, 76, 76],
    [85, 255],
  ]);
});
test("ranges convert both ways and separate colors are put together", () => {
  const planes: [Uint8Array, Uint8Array] = [Uint8Array.of(16, 235), Uint8Array.of(16, 128, 240)];
  changeRange(planes, true);
  expect(planes.map((plane) => [...plane])).toEqual([
    [0, 255],
    [0, 128, 255],
  ]);
  changeRange(planes, false);
  expect(planes.map((plane) => [...plane])).toEqual([
    [16, 235],
    [16, 128, 240],
  ]);
  const colors = interleave({ u: Uint8Array.of(1, 2), v: Uint8Array.of(3, 4), stride: 1 }, 1, 2, 4);
  expect([...colors]).toEqual([1, 3, 0, 0, 2, 4, 0, 0]);
});
