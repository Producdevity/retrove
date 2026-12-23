import { expect, test, vi } from "vite-plus/test";
import { LoopSources } from "../foundation/loop-sources";
import { RunLoopMode } from "../foundation/ports";
import { RunLoopModes } from "../foundation/run-loop-modes";
import { runLoopTurns } from "./run-loop-turns";

const LOOP = 64;
function fixture(thread: number) {
  const state = {
    ...{ started: false, ready: false, due: Infinity, performed: false },
    ...{ queued: false, visible: true, links: new Set<string>() },
  };
  const pumpLoop = vi.fn(async (_loop: number, _mode: string) => state.performed);
  const scheduler = {
    pollThread: async () => false,
    hasThreadSource: () => false,
    pumpLoop,
    nextDue: () => state.due,
    waiting: () => state.due < Infinity,
  };
  const pump = vi.fn(async () => true);
  const turns = runLoopTurns({
    ...{ scheduler, sources: new LoopSources(), threadId: () => thread },
    commitChanges: () => undefined,
    ports: { hasPort: () => false },
    commonModes: new RunLoopModes(),
    mainQueue: { drain: async () => state.queued, pending: () => state.queued },
    links: {
      hasLinks: (mode) => state.links.has(mode ?? ""),
      linksDue: () => true,
      fireLinks: async () => true,
    },
    nestedUI: {
      started: () => state.started,
      displays: () => state.visible,
      ready: () => state.ready,
      pump,
    },
  });
  return { state, turns, pump, pumpLoop };
}

test("the main run loop has sources once the application runs, and turns with the display", async () => {
  const { state, turns, pump } = fixture(1);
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
});

test("the main run loop fires timers and performs in every mode, before the application runs too", async () => {
  const { state, turns, pumpLoop } = fixture(1);
  for (const mode of [RunLoopMode.Default, "GameMode"]) {
    state.due = 0;
    expect(turns.alive(LOOP, mode)).toBe(true);
    expect(turns.pending(LOOP, mode)).toBe(true);
    state.performed = true;
    expect((await turns.poll(LOOP, mode)).delivered).toBe(true);
    expect(pumpLoop).toHaveBeenLastCalledWith(LOOP, mode);
  }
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
  expect(pumpLoop).toHaveBeenCalledWith(LOOP, RunLoopMode.Default);
  expect(pump).not.toHaveBeenCalled();
});

test("the main queue is drained in the common modes of the main run loop", async () => {
  const { state, turns } = fixture(1);
  state.queued = true;
  for (const [mode, main] of [
    [RunLoopMode.Default, true],
    ["UITrackingRunLoopMode", true],
    ["GameMode", false],
  ] as const) {
    expect(turns.pending(LOOP, mode)).toBe(main);
    expect(turns.alive(LOOP, mode)).toBe(main);
    expect((await turns.poll(LOOP, mode)).delivered).toBe(main);
  }
  const other = fixture(2);
  other.state.queued = true;
  expect(other.turns.pending(LOOP, RunLoopMode.Default)).toBe(false);
});

test("display links take part in the runs of their modes unless the app is in the background", async () => {
  const { state, turns } = fixture(1);
  state.links.add("GameMode");
  expect(turns.alive(LOOP, "GameMode")).toBe(true);
  expect(turns.pending(LOOP, "GameMode")).toBe(true);
  expect((await turns.poll(LOOP, "GameMode")).delivered).toBe(true);
  expect(turns.pending(LOOP, RunLoopMode.Default)).toBe(false);
  state.visible = false;
  expect(turns.pending(LOOP, "GameMode")).toBe(false);
  expect((await turns.poll(LOOP, "GameMode")).delivered).toBe(false);
});
