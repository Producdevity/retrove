import { expect, test } from "vite-plus/test";
import { autoresized } from "./autoresizing";

const FILL = 0b010010;
const CENTERED = 0b101101;

test("a flexible width and height absorb the whole change", () => {
  expect(autoresized([0, 0, 320, 480], FILL, [320, 480], [320, 568])).toEqual([0, 0, 320, 568]);
  expect(autoresized([10, 20, 300, 400], FILL, [320, 480], [480, 320])).toEqual([10, 20, 460, 240]);
});
test("flexible margins share the change in proportion to their sizes", () => {
  expect(autoresized([110, 190, 100, 100], CENTERED, [320, 480], [420, 568])).toEqual([
    160, 234, 100, 100,
  ]);
  expect(autoresized([60, 0, 100, 50], 0b101, [200, 50], [300, 50])).toEqual([120, 0, 100, 50]);
});
test("a bottom toolbar keeps its height and an unmasked view stays where it is", () => {
  expect(autoresized([0, 436, 320, 44], 0b001010, [320, 480], [320, 568])).toEqual([
    0, 524, 320, 44,
  ]);
  expect(autoresized([5, 6, 7, 8], 0, [320, 480], [320, 568])).toEqual([5, 6, 7, 8]);
});
test("parts without a size share the change evenly and lengths never go negative", () => {
  expect(autoresized([0, 0, 50, 0], 0b101, [50, 0], [70, 0])).toEqual([10, 0, 50, 0]);
  expect(autoresized([10, 0, 20, 20], 0b10, [40, 20], [5, 20])).toEqual([10, 0, 0, 20]);
});
