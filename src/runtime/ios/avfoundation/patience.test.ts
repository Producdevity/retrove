import { onTestFinished, expect, test, vi } from "vite-plus/test";
import { Patience } from "./patience";

test("a wait ends after its limit, which every sign of life starts anew", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  const ended = vi.fn(),
    patience = new Patience(1000, ended);
  patience.start();
  await vi.advanceTimersByTimeAsync(900);
  patience.start();
  await vi.advanceTimersByTimeAsync(900);
  expect(ended).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(ended).toHaveBeenCalledOnce();
  patience.start();
  patience.stop();
  await vi.advanceTimersByTimeAsync(2000);
  expect(ended).toHaveBeenCalledOnce();
});
