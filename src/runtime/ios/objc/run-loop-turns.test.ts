import { expect, test, vi } from "vite-plus/test";
import { LoopSources } from "../foundation/loop-sources";
import { RunLoopMode } from "../foundation/ports";
import type { RunLoop } from "../foundation/runloop";
import { runLoopTurns } from "./run-loop-turns";

const LOOP = 64;
function fixture(thread: number) {
  const state = { started: false, ready: false, due: Infinity };
  const pumpLoop = vi.fn(async (_loop: number) => {});
  const scheduler: RunLoop = {
    later: () => {},
    unscheduleTimer: async () => {},
    pollThread: async () => false,
    hasThreadSource: () => false,
    pending: () => 0,
    timerDue: () => undefined,
    scheduledTimers: () => [],
    pump: async () => {},
    pumpLoop,
    nextDue: () => state.due,
  };
  const pump = vi.fn(async () => true);
  const turns = runLoopTurns(
    { scheduler, sources: new LoopSources(), threadId: () => thread },
    { started: () => state.started, ready: () => state.ready, pump },
  );
  return { state, turns, pump, pumpLoop };
}

test("the main run loop has sources once the application runs, and turns with the display", async () => {
  const { state, turns, pump, pumpLoop } = fixture(1);
  expect(turns.alive(LOOP, RunLoopMode.Default)).toBe(false);
  state.started = true;
  expect(turns.alive(LOOP, RunLoopMode.Default)).toBe(true);
  expect(turns.alive(LOOP, "GameMode")).toBe(false);
  expect(turns.pending(LOOP, RunLoopMode.Default)).toBe(false);
  state.ready = true;
  expect(turns.pending(LOOP, RunLoopMode.Default)).toBe(true);
  expect(turns.pending(LOOP, "GameMode")).toBe(false);
  expect(await turns.poll(LOOP, RunLoopMode.Default)).toEqual({
    delivered: false,
    refreshed: true,
  });
  expect(await turns.poll(LOOP, "GameMode")).toEqual({ delivered: false, refreshed: false });
  expect(pump).toHaveBeenCalledTimes(1);
  expect(pumpLoop).not.toHaveBeenCalled();
});

test("another thread's run loop lives on its timers and never pumps UIKit", async () => {
  const { state, turns, pump, pumpLoop } = fixture(2);
  state.started = true;
  expect(turns.alive(LOOP, RunLoopMode.Default)).toBe(false);
  state.due = performance.now() + 60_000;
  expect(turns.alive(LOOP, RunLoopMode.Default)).toBe(true);
  expect(turns.pending(LOOP, RunLoopMode.Default)).toBe(false);
  state.due = 0;
  expect(turns.pending(LOOP, RunLoopMode.Default)).toBe(true);
  await turns.poll(LOOP, RunLoopMode.Default);
  expect(pumpLoop).toHaveBeenCalledWith(LOOP);
  expect(pump).not.toHaveBeenCalled();
});
