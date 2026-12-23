import { expect, it } from "vite-plus/test";
import { CODE_EVENTS_KEPT, CodeEventLog, type CodeEvent } from "./code-events";

it("credits what follows an event until 500 ms after its last step, and keeps the latest events", () => {
  const shown: CodeEvent[] = [],
    log = new CodeEventLog(shown),
    spell = log.start("drop", 1000.26);
  log.step(spell, 1000.26, 1002.36, 3);
  log.restored(1100, 1100.5);
  log.step(spell, 1700, 1701, 2);
  log.finish(spell);
  log.refetched(2200, 4);
  log.refetched(2202, 6);
  log.restored(2300, 2301);
  expect(shown).toEqual([
    {
      kind: "drop",
      atMs: 1000,
      spanMs: 700.7,
      workMs: 3.1,
      longestStepMs: 2.1,
      steps: 2,
      slots: 5,
      restored: 1,
      restoreMs: 0.5,
      refetched: 1,
      refetchMs: 4,
    },
  ]);
  for (let k = 0; k < CODE_EVENTS_KEPT; k++) log.once("arm", 3000 + k, 3001 + k, 1);
  expect(shown).toHaveLength(CODE_EVENTS_KEPT);
  expect(shown[0]).toMatchObject({ kind: "arm", atMs: 3000 });
  log.restored(3040, 3041);
  expect(shown.every((event) => event.restored === 1)).toBe(true);
});
