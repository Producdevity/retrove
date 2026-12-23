import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { MEDIA_EVENT_MS } from "../media-event";
import { FakeVideo } from "../fake-video";
import { elementFrames } from "./element-frames";
import { FrameOrder } from "./frame-order";

const samples = {
  count: 3,
  at: Float64Array.of(0, 1, 2),
  bytes: Float64Array.of(1, 1, 1),
  decode: Float64Array.of(0, 10, 20),
  // The second sample is shown last.
  presentation: Float64Array.of(0, 20, 10),
  duration: Float64Array.of(10, 10, 10),
  keys: undefined,
};
const open = (video: FakeVideo) =>
  elementFrames(() => video.node(), "blob:movie", {
    order: new FrameOrder(samples),
    seconds: (ticks) => ticks / 10,
    timely: (work) => work(),
  });

test("pictures come in the order they are shown, each from its middle", async () => {
  vi.stubGlobal("HTMLVideoElement", FakeVideo);
  const video = new FakeVideo(),
    sought: number[] = [],
    cursor = open(video).open(0);
  video.addEventListener("seeked", () => sought.push(video.currentTime));
  const ticks = [];
  for (let frame = await cursor.next(); frame; frame = await cursor.next()) ticks.push(frame.ticks);
  expect(ticks).toEqual([0, 10, 20]);
  expect(sought).toEqual([0.5, 1.5, 2.5]);
  cursor.close();
  expect(video.disposed).toBe(true);
  vi.unstubAllGlobals();
});
test("closing ends a wait for a movie that never loads", async () => {
  const cursor = open(new FakeVideo({ width: 1, height: 1, seconds: 1, held: true })).open(0),
    frame = cursor.next();
  cursor.close();
  await expect(frame).rejects.toThrow("The movie cannot be decoded");
  expect(await cursor.next()).toBeUndefined();
});
test("a movie that says nothing fails after a while", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  const held = open(new FakeVideo({ width: 1, height: 1, seconds: 1, held: true })).open(0),
    loading = expect(held.next()).rejects.toMatchObject({ code: -11821 });
  await vi.advanceTimersByTimeAsync(MEDIA_EVENT_MS);
  await loading;

  const video = new FakeVideo({ width: 1, height: 1, seconds: 1 });
  Object.defineProperty(video, "currentTime", { set: () => undefined, get: () => 0 });
  const seeking = expect(open(video).open(0).next()).rejects.toMatchObject({ code: -11821 });
  await vi.advanceTimersByTimeAsync(MEDIA_EVENT_MS);
  await seeking;
});
