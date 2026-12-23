import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { RuntimeOptions } from "../runtime/ios/runtime/runtime";
import { PlayerSession } from "./session";

const game = vi.hoisted(() => ({
  /** What the game still does once it is stopped. */
  close: (): Promise<void> => Promise.resolve(),
}));
vi.mock("../runtime/ios/runtime/runtime", () => ({
  runGuest: async (_: unknown, { signal }: RuntimeOptions) => {
    await new Promise((resolve) => signal?.addEventListener("abort", resolve));
    await game.close();
    throw signal?.reason;
  },
}));
vi.mock("../runtime/session-lock", () => ({
  withApplicationSession: (_: unknown, run: () => Promise<void>) => run(),
}));
vi.mock("./media/audio-visibility", () => ({
  AudioVisibility: class {
    resume = (): Promise<void> => Promise.resolve();
    close = (): void => undefined;
  },
}));

const report = { diagnostic: vi.fn(), snapshot: vi.fn(), finish: vi.fn() };
/** Only what a session touches here; the game itself is a stand-in. */
function start(): PlayerSession {
  const parts: unknown[] = [
    { played: () => Promise.resolve() },
    { id: "ios:test" },
    {},
    { host: {}, close: () => undefined },
    report,
    {},
  ];
  const created: unknown = Reflect.construct(PlayerSession, parts);
  if (!(created instanceof PlayerSession)) throw new Error("No session.");
  void created.start();
  return created;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "closed";
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  report.finish.mockClear();
});
/** Leaves with the Library button, and tells after how long the player could go. */
async function leave(session: PlayerSession): Promise<number> {
  await vi.advanceTimersByTimeAsync(0);
  const began = Date.now();
  let left: number | undefined;
  void session.stop().then(() => (left = Date.now() - began));
  await vi.advanceTimersByTimeAsync(60_000);
  if (left === undefined) throw new Error("The player never left.");
  return left;
}

it("leaves although a write never ends", async () => {
  game.close = () => new Promise(() => undefined);
  const waited = await leave(start());
  expect(waited).toBeGreaterThan(3000);
  expect(waited).toBeLessThan(10_000);
});
it("waits for a slow save to finish before it leaves", async () => {
  let saved = 0;
  game.close = () =>
    new Promise((resolve) =>
      setTimeout(() => {
        saved = Date.now();
        resolve();
      }, 3000),
    );
  const session = start(),
    began = Date.now();
  expect(await leave(session)).toBe(saved - began);
  expect(saved - began).toBe(3000);
  expect(report.finish).toHaveBeenCalledExactlyOnceWith("stopped", "App closed");
});
it("does not hold up a game that closes at once", async () => {
  game.close = () => Promise.resolve();
  expect(await leave(start())).toBe(0);
});
