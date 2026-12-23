import { expect, test } from "vite-plus/test";
import { randomState } from "./cpu-state";
import { Random } from "./random";
import { ReferenceCpu } from "./reference";
import { TranslatedCpu } from "./subject";

const Start = 0x10_0000;
const QaddUnsigned = 0xf3000010; // vqadd.u8 d0, d0, d0

test("a saturating instruction saturates but leaves QC clear, unlike the manual", async () => {
  const code = new Uint8Array(0x1000);
  new DataView(code.buffer).setUint32(0, QaddUnsigned, true);
  const state = randomState(new Random(1), "integer");
  state.lanes.fill(0xffffffff, 0, 2);
  const reference = await ReferenceCpu.open(Start, code.length);
  reference.write(Start, code);
  const expected = reference.run(Start, Start + 4, 1, state);
  reference.close();
  const run = (await new TranslatedCpu(Start, code).load([{ start: Start, end: Start + 4 }])).get(
    Start,
  );
  const actual = run?.(state);
  expect(actual?.lanes).toEqual(expected.lanes);
  expect([expected.saturated, actual?.saturated]).toEqual([true, false]);
});
