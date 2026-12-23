import { expect, test } from "vite-plus/test";
import { secondsOfTime } from "../../media/core-media-time";
import { editedParts } from "./edits";
import { clip, endOf, place, ticks, ticksAt, toMedia, toTrack } from "./timeline";
import type { Part, Span } from "./timeline";

const span = (start: number, duration: number, scale = 600): Span => ({
  start: ticks(start, scale),
  duration: ticks(duration, scale),
});
const seconds = ({ media, from, to }: Part<string>) => [
  media,
  ...[from.start, from.duration, to.start, to.duration].map(secondsOfTime),
];

test("a part without edits shows the whole media", () => {
  const parts = editedParts({ timescale: 1000 }, { edits: [], timescale: 600 }, 1200, "a");
  expect(parts.map(seconds)).toEqual([["a", 0, 2, 0, 2]]);
});
test("edits delay, cut and hold what a track shows", () => {
  const edits = [
    { start: undefined, duration: 500, rate: 1 },
    { start: 300, duration: 1000, rate: 1 },
    { start: 600, duration: 250, rate: 0 },
    { start: 0, duration: 500, rate: 2 },
  ];
  const parts = editedParts({ timescale: 1000 }, { edits, timescale: 600 }, 1200, "a");
  expect(parts.map(seconds)).toEqual([
    [undefined, 0, 0.5, 0, 0.5],
    ["a", 0.5, 1, 0.5, 1],
    ["a", 1, 0, 1.5, 0.25],
    ["a", 0, 1, 1.75, 0.5],
  ]);
});
test("an edit that is longer than its media by the rounding of the clocks ends with the media", () => {
  const edits = [{ start: 1, duration: 34, rate: 1 }],
    [part] = editedParts({ timescale: 1000 }, { edits, timescale: 600 }, 20, "a");
  expect(part && ticksAt(endOf(part.to), 600)).toBe(19);
});
test("cutting a part that plays faster cuts its media at the same speed", () => {
  const fast = { media: "a", from: span(600, 1200), to: span(0, 600) };
  expect(clip([fast], span(150, 300)).map(seconds)).toEqual([["a", 1.5, 1, 0.25, 0.5]]);
  expect(secondsOfTime(toMedia(fast, ticks(300, 600)))).toBe(2);
  expect(secondsOfTime(toTrack(fast, ticks(1200, 600)))).toBe(0.5);
});
test("a clip is placed at a new time and stretched to the span it gets", () => {
  const parts = [
    { media: "a", from: span(0, 600), to: span(0, 600) },
    { media: "b", from: span(0, 600), to: span(600, 600) },
  ];
  expect(place(parts, span(300, 600), span(6000, 1200)).map(seconds)).toEqual([
    ["a", 0.5, 0.5, 10, 1],
    ["b", 0, 0.5, 11, 1],
  ]);
});
