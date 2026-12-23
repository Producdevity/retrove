import { expect, test } from "vite-plus/test";
import { release } from "./assemble";
import type { Resources } from "./guest-imports";
import { RunState } from "./run-state";

test("whatever fails while a run is closed, the files are closed and the first failure is told", async () => {
  const closed: string[] = [];
  const fails = (name: string) => () => {
    closed.push(name);
    throw new Error(name);
  };
  const resources: Resources = {
    closeGraphics: fails("graphics"),
    sounds: { close: fails("sounds") },
    queues: { close: fails("queues") },
    closeAudioFiles: () => Promise.resolve().then(fails("audio files")),
    closeDatabases: fails("databases"),
    closeFiles: async () => {
      await Promise.resolve();
      closed.push("files");
    },
  };
  await expect(release(new RunState(), resources)).rejects.toThrow("graphics");
  expect(closed).toEqual(["graphics", "sounds", "queues", "audio files", "databases", "files"]);
});
