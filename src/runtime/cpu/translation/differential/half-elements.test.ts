import { describe, expect, test } from "vite-plus/test";
import { DataMiddle, DataStart, randomState, type CpuState } from "./cpu-state";
import { Random } from "./random";
import { TranslatedCpu } from "./subject";

/**
 * Cases the comparison leaves out: Unicorn's build aborts on 16-bit element copies and structures, and its VABS of
 * narrow elements and VABD of signed words are wrong. The expectations here follow the manual's pseudocode.
 */
const Start = 0x10_0000;
const Base = 0;
const D = 16;
const Middle = DataMiddle - DataStart;

/** Runs each ARM word from its own random state, with and without WebAssembly SIMD. */
async function run(
  words: readonly number[],
  check: (k: number, before: CpuState, after: CpuState) => void,
) {
  const code = new Uint8Array(4 * words.length + 0x1000),
    view = new DataView(code.buffer);
  words.forEach((word, k) => view.setUint32(4 * k, word, true));
  const ranges = words.map((_, k) => ({ start: Start + 4 * k, end: Start + 4 * k + 4 }));
  for (const simd of [true, false]) {
    const runs = await new TranslatedCpu(Start, code, simd).load(ranges),
      random = new Random(7);
    words.forEach((word, k) => {
      const before = randomState(random, "integer"),
        runner = runs.get(Start + 4 * k);
      before.core[Base] = DataMiddle;
      if (!runner) throw new Error("Unsupported " + word.toString(16));
      check(k, before, runner(before));
    });
  }
}
const halves = (state: CpuState) => new Uint16Array(state.lanes.buffer.slice(0));
const dataHalves = (state: CpuState) => new Uint16Array(state.data.buffer.slice(0));
/** Halfword `element` of register `d`. */
const at = (d: number, element: number) => 4 * d + element;

test("VDUP.16 copies any halfword of a D register", async () => {
  const cases = [0, 1, 2, 3].flatMap((index) => [false, true].map((q) => ({ index, q })));
  const words = cases.map(({ index, q }) => {
    const imm4 = (index << 2) | 2;
    return (0xf3f00c05 | (imm4 << 16) | (q ? 0x40 : 0)) >>> 0;
  });
  await run(words, (k, before, after) => {
    const { index = 0, q = false } = cases[k] ?? {},
      expected = halves(before),
      value = expected[at(5, index)] ?? 0;
    expected.fill(value, at(D, 0), at(D + (q ? 2 : 1), 0));
    expect(halves(after)).toEqual(expected);
  });
});

describe("16-bit structures", () => {
  /** Type field, elements per structure, register step and registers per element. */
  const Multiple = [
    [0b0000, 4, 1, 1],
    [0b0001, 4, 2, 1],
    [0b0011, 2, 2, 2],
    [0b0100, 3, 1, 1],
    [0b0101, 3, 2, 1],
    [0b1000, 2, 1, 1],
    [0b1001, 2, 2, 1],
  ] as const;
  test("VLDn and VSTn interleave whole registers", async () => {
    const cases = Multiple.flatMap((form) => [true, false].map((load) => ({ form, load })));
    const words = cases.map(
      ({ form, load }) => (0xf440004d | (load ? 1 << 21 : 0) | (form[0] << 8)) >>> 0,
    );
    await run(words, (k, before, after) => {
      const entry = cases[k];
      if (!entry) throw new Error("No case");
      const [, count, step, repeat] = entry.form,
        lanes = halves(before),
        memory = dataHalves(before);
      let address = Middle / 2;
      for (let r = 0; r < repeat; r++)
        for (let element = 0; element < 4; element++)
          for (let s = 0; s < count; s++, address++) {
            const lane = at(D + s * step + r, element);
            if (entry.load) lanes[lane] = memory[address] ?? 0;
            else memory[address] = lanes[lane] ?? 0;
          }
      expect(halves(after)).toEqual(lanes);
      expect(dataHalves(after)).toEqual(memory);
      expect(after.core[Base]).toBe(DataMiddle + 8 * count * repeat);
    });
  });

  test("one structure goes to and from any lane", async () => {
    const cases = [1, 2, 3, 4].flatMap((count) =>
      [0, 1, 2, 3].flatMap((index) =>
        (count === 1 ? [1] : [1, 2]).flatMap((step) =>
          [true, false].map((load) => ({ count, index, step, load })),
        ),
      ),
    );
    const words = cases.map(({ count, index, step, load }) => {
      const align = (index << 2) | ((step - 1) << 1);
      const fields = (load ? 1 << 21 : 0) | ((count - 1) << 8) | (align << 4);
      return (0xf4c0040d | fields) >>> 0;
    });
    await run(words, (k, before, after) => {
      const { count = 0, index = 0, step = 1, load = false } = cases[k] ?? {},
        lanes = halves(before),
        memory = dataHalves(before);
      for (let s = 0; s < count; s++) {
        const lane = at(D + s * step, index);
        if (load) lanes[lane] = memory[Middle / 2 + s] ?? 0;
        else memory[Middle / 2 + s] = lanes[lane] ?? 0;
      }
      expect(halves(after)).toEqual(lanes);
      expect(dataHalves(after)).toEqual(memory);
      expect(after.core[Base]).toBe(DataMiddle + 2 * count);
    });
  });

  test("one structure goes to all lanes", async () => {
    const cases = [1, 2, 3, 4].flatMap((count) => [0, 1].map((spaced) => ({ count, spaced })));
    const words = cases.map(
      ({ count, spaced }) => (0xf4e00c4d | ((count - 1) << 8) | (spaced << 5)) >>> 0,
    );
    await run(words, (k, before, after) => {
      const { count = 0, spaced = 0 } = cases[k] ?? {},
        lanes = halves(before),
        memory = dataHalves(before);
      for (let s = 0; s < count; s++) {
        const value = memory[Middle / 2 + s] ?? 0,
          first = D + s * (1 + spaced);
        // VLD1 fills a second register instead of spacing them.
        const end = first + (count === 1 ? 1 + spaced : 1);
        lanes.fill(value, at(first, 0), at(end, 0));
      }
      expect(halves(after)).toEqual(lanes);
      expect(after.core[Base]).toBe(DataMiddle + 2 * count);
    });
  });
});

test("VABS wraps at the minimum and keeps neighbouring elements apart", async () => {
  // vabs.s8 q8, q2; vabs.s16 q8, q2
  await run([0xf3f10344, 0xf3f50344], (k, before, after) => {
    const View = k ? Int16Array : Int8Array,
      expected = new View(before.lanes.buffer.slice(0)),
      perDouble = expected.length / 32;
    for (let element = 0; element < 2 * perDouble; element++)
      expected[D * perDouble + element] = Math.abs(expected[4 * perDouble + element] ?? 0);
    expect(new View(after.lanes.buffer.slice(0))).toEqual(expected);
  });
});

test("VABD.S32 and VABA.S32 take the difference before it wraps", async () => {
  // vabd.s32 q8, q1, q2; vaba.s32 q8, q1, q2
  const words = Array.from({ length: 64 }, (_, k) => (k & 1 ? 0xf2620754 : 0xf2620744));
  await run(words, (k, before, after) => {
    const expected = before.lanes.slice(),
      signed = new Int32Array(before.lanes.buffer);
    for (let lane = 0; lane < 4; lane++) {
      const difference = Math.abs((signed[4 + lane] ?? 0) - (signed[8 + lane] ?? 0));
      expected[2 * D + lane] = difference + (k & 1 ? (before.lanes[2 * D + lane] ?? 0) : 0);
    }
    expect(after.lanes).toEqual(expected);
  });
});
