import { expect, test } from "vite-plus/test";
import { PointerPhase } from "../touch/pointer-queue";
import { ContinuousKind, ContinuousTracker } from "./continuous";
import { GestureState } from "./states";

function pan() {
  const tracker = new ContinuousTracker(ContinuousKind.Pan);
  let time = 0;
  const feed = (type: PointerPhase, id: number, x: number) => {
    time += 0.1;
    return tracker.feed({ type, id, point: [x, 0], time });
  };
  return { tracker, feed };
}

test("a second finger that lands is not movement", () => {
  const { tracker, feed } = pan();
  feed(PointerPhase.Down, 1, 0);
  feed(PointerPhase.Down, 2, 100);
  expect(feed(PointerPhase.Move, 2, 101)).toEqual([]);
  expect(feed(PointerPhase.Move, 2, 140)).toEqual([GestureState.Began]);
  expect(tracker.translation).toEqual([20, 0]);
});

test("a finger that lifts from a running pan leaves its translation and no speed", () => {
  const { tracker, feed } = pan();
  feed(PointerPhase.Down, 1, 0);
  feed(PointerPhase.Down, 2, 100);
  feed(PointerPhase.Move, 2, 140);
  feed(PointerPhase.Up, 2, 140);
  expect(tracker.translation).toEqual([20, 0]);
  expect(tracker.velocity).toEqual([0, 0]);
  feed(PointerPhase.Move, 1, 5);
  expect(tracker.translation).toEqual([25, 0]);
});
