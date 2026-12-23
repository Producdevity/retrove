import { expect, test } from "vite-plus/test";
import { differences, DataStart, type CpuState, type Outcome } from "./cpu-state";
import { caseState, CODE_BYTES, CODE_START, describe, placeCases, type Case } from "./differential";
import type { Form } from "./form";
import { Random } from "./random";
import { ReferenceCpu, REFUSED } from "./reference";
import { TranslatedCpu } from "./subject";

const SP = 13;
const STATES = 4;
const ENCODINGS = 2000;
const HALF_BYTES = 2;
const TIMEOUT = 60_000;
/** Offsets from address 0, as of fields behind a null pointer, aligned for exclusives. */
const NEAR_NULL = 8;
const FIELD_BYTES = 64;

/** What is wrong with the armed code for `c` from `state`. */
function check(reference: ReferenceCpu, c: Case, actual: Outcome, state: CpuState): string[] {
  const expected = reference.run(c.start, c.end, c.count, state);
  if (expected.pc !== REFUSED) return differences(expected, actual, DataStart);
  // A Thumb instruction in an IT block follows the IT instruction.
  const pc = c.count ? c.start : c.start + HALF_BYTES;
  const lines = differences({ ...state, pc, saturated: false }, actual, DataStart);
  if (actual.fault === undefined) lines.push("no fault");
  return lines;
}
function lookUp(runs: Awaited<ReturnType<TranslatedCpu["load"]>>, c: Case) {
  const run = runs.get(c.start);
  if (!run) throw new Error(`No code for ${c.form.name}`);
  return run;
}
/** The state of a case with its base register moved so that the access lands near address 0. */
function nullState(c: Case, random: Random): CpuState | undefined {
  const state = caseState(c, random);
  if (!c.access) return undefined;
  const field = random.below(NEAR_NULL) * FIELD_BYTES;
  state.core[c.access.base] = field - c.access.delta;
  return state;
}

/**
 * Declares a test that runs the memory accesses among `forms` with fault checks: near address 0 they stop where
 * Unicorn faults, with every register and all memory as before the instruction, and elsewhere nothing changes.
 */
export function faultsLikeUnicorn(title: string, forms: readonly Form[]): void {
  const memory = forms.filter(({ access }) => access);
  test(
    `${title} fault near address 0`,
    async () => {
      const random = new Random(1),
        code = new Uint8Array(CODE_BYTES),
        encodings = Math.ceil(ENCODINGS / memory.length);
      const cases = placeCases({ forms: memory, encodings }, random, code).filter(
        ({ access }) => access && access.base !== SP,
      );
      const reference = await ReferenceCpu.open(CODE_START, CODE_BYTES),
        subject = new TranslatedCpu(CODE_START, code, true, true);
      reference.write(CODE_START, code);
      const lines: string[] = [];
      let faults = 0;
      const runs = new Map(await subject.load(cases.filter((c) => !c.form.branches)));
      for (const c of cases) {
        if (c.form.branches)
          for (const [start, run] of await subject.load([c])) runs.set(start, run);
        const probe = caseState(c, random);
        if (!runs.has(c.start) || reference.run(c.start, c.end, c.count, probe).pc === REFUSED)
          continue;
        for (let k = 0; k < STATES; k++)
          for (const state of [caseState(c, random), nullState(c, random)]) {
            if (!state) continue;
            const actual = lookUp(runs, c)(state),
              wrong = check(reference, c, actual, state);
            if (actual.fault !== undefined) faults++;
            if (wrong.length) lines.push(`${c.form.name} ${describe(c, state, wrong)}`);
          }
      }
      reference.close();
      expect(lines.slice(0, FIELD_BYTES)).toEqual([]);
      expect(faults).toBeGreaterThan(cases.length);
    },
    TIMEOUT,
  );
}
