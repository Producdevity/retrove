import { expect, test } from "vite-plus/test";
import {
  DataMiddle,
  DataStart,
  differences,
  integer,
  randomState,
  type CpuState,
  type Outcome,
} from "./cpu-state";
import type { Fields } from "./encoding";
import { hex } from "./encoding";
import type { Access, Form } from "./form";
import { Random } from "./random";
import { ReferenceCpu, REFUSED } from "./reference";
import { TranslatedCpu } from "./subject";

export const CODE_START = 0x10_0000;
export const CODE_BYTES = 0x4_0000;
const WORD_BYTES = 4;
const HALF_BITS = 16;
const HALF_BYTES = 2;
const HALF_MASK = 0xffff;
const ALIGNMENT = 64;
/** Room between cases: PC-relative loads read the same bytes on both CPUs. */
const STRIDE = 32;
const Margin = 0x2000;
const ATTEMPTS = 200;
/** Index register values, before the instruction's own shift. */
const INDEX_LIMIT = 17;
const IT_ODDS = 6;
const PC_ODDS = 12;
const PC = 15;
const It = { Base: 0xbf00, Conditions: 14, Shift: 4, Single: 8 } as const;
const EXAMPLES = 3;
const DIFFERENCES = 4;

export interface Case {
  readonly form: Form;
  readonly fields: Fields;
  readonly word: number;
  /** Address with the Thumb bit, and the end of its instructions. */
  readonly start: number;
  readonly end: number;
  /** Instructions to run; 0 runs an IT block to its end, as Unicorn does not count skipped ones. */
  readonly count: number;
  readonly small: number;
  readonly access: Access | undefined;
}
/** Results for the instructions sharing one label. */
interface Tally {
  cases: number;
  /** Encodings Unicorn does not run, which are not compared. */
  refused: number;
  /** Refused encodings that the translator does run; most are UNDEFINED or missing in Unicorn. */
  unchecked: number;
  /** Encodings Unicorn runs that the translator does not support. */
  unsupported: number;
  wrong: number;
  readonly examples: string[];
}
interface DifferentialOptions {
  readonly forms: readonly Form[];
  readonly seed: number;
  readonly encodings: number;
  readonly states: number;
  /** Translate for an engine with WebAssembly SIMD. */
  readonly simd: boolean;
}

function drawFields(form: Form, random: Random): Fields | undefined {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const wide = form.thumb && form.encoding.bits > HALF_BITS;
    const fields: Record<string, number> = {
      ...form.encoding.draw(random, form.registers ?? "", wide),
    };
    for (const letter of form.pc ?? "") if (random.chance(PC_ODDS)) fields[letter] = PC;
    for (const [copy, original] of Object.entries(form.repeats ?? {}))
      fields[copy] = fields[original] ?? 0;
    if (form.valid?.(fields) ?? true) return fields;
  }
  return undefined;
}

/** Places generated instructions in memory, wrapping some Thumb ones in an IT block. */
export function placeCases(
  { forms, encodings }: Pick<DifferentialOptions, "forms" | "encodings">,
  random: Random,
  code: Uint8Array,
) {
  const view = new DataView(code.buffer),
    cases: Case[] = [];
  let at = Margin;
  for (const form of forms)
    for (let k = 0; k < encodings; k++) {
      const fields = drawFields(form, random);
      if (!fields) continue;
      if (at + Margin > code.length) throw new RangeError("Too many cases for the code area");
      const word = form.encoding.encode(fields),
        small = random.below(INDEX_LIMIT),
        access = form.access?.(fields, small);
      let cursor = at + (form.thumb && random.coin() ? HALF_BYTES : 0);
      const start = cursor;
      const inIt = form.thumb && !form.branches && random.chance(IT_ODDS);
      const half = (value: number) => {
        view.setUint16(cursor, value, true);
        cursor += HALF_BYTES;
      };
      if (inIt) half(It.Base | (random.below(It.Conditions) << It.Shift) | It.Single);
      if (!form.thumb) {
        view.setUint32(cursor, word, true);
        cursor += WORD_BYTES;
      } else {
        if (form.encoding.bits > HALF_BITS) half(word >>> HALF_BITS);
        half(word & HALF_MASK);
      }
      const base = CODE_START + start;
      cases.push({
        form,
        fields,
        word,
        start: form.thumb ? base | 1 : base,
        end: CODE_START + cursor,
        count: inIt ? 0 : 1,
        small,
        access,
      });
      at += STRIDE;
    }
  return cases;
}

export function caseState({ form, fields, access }: Case, random: Random): CpuState {
  const lanes = typeof form.lanes === "function" ? form.lanes(fields) : (form.lanes ?? "integer");
  const state = randomState(random, lanes);
  if (access) {
    if (access.index) state.core[access.index.register] = access.index.value;
    const unaligned = access.aligned ? 0 : random.below(WORD_BYTES);
    const middle = DataMiddle & ~(ALIGNMENT - 1);
    state.core[access.base] = middle + unaligned - access.delta;
  }
  if (form.targets) {
    for (const register of form.targets(fields)) state.core[register] = target(random);
    const words = new Uint32Array(state.data.buffer);
    words.forEach((_, index) => (words[index] = target(random)));
    if (access) state.core[access.base] = DataMiddle - access.delta;
  }
  return state;
}
/** A branch target: ARM code at a word boundary or Thumb code at any halfword. */
function target(random: Random): number {
  const value = integer(random);
  return (value & 1 ? value : value & ~(WORD_BYTES - 1)) >>> 0;
}

export function describe(c: Case, state: CpuState, lines: readonly string[]): string {
  const registers = [...new Set((c.form.registers ?? "") + (c.form.pc ?? ""))]
    .map((letter) => c.fields[letter] ?? 0)
    .filter((n) => n < PC)
    .map((n) => `r${n}=${hex(state.core[n] ?? 0)}`);
  const place = `${hex(c.word)}${!c.count ? " in IT" : ""} at ${hex(c.start)}`;
  return `${place} [${registers.join(" ")} cpsr=${hex(state.cpsr)}]: ${lines.slice(0, DIFFERENCES).join("; ")}`;
}

/** Runs every generated case on Unicorn and on translated code and tallies the differences. */
async function runDifferential(options: DifferentialOptions): Promise<ReadonlyMap<string, Tally>> {
  const random = new Random(options.seed),
    code = new Uint8Array(CODE_BYTES);
  const cases = placeCases(options, random, code);
  const reference = await ReferenceCpu.open(CODE_START, CODE_BYTES),
    subject = new TranslatedCpu(CODE_START, code, options.simd);
  reference.write(CODE_START, code);
  const runs = new Map(await subject.load(cases.filter((c) => !c.form.branches)));
  // A module links branches between its functions, so a branch gets a module of its own.
  for (const c of cases)
    if (c.form.branches) for (const [start, run] of await subject.load([c])) runs.set(start, run);
  const tallies = new Map<string, Tally>();
  for (const c of cases) {
    const label = c.form.label?.(c.fields);
    const name = c.form.name + (label ? " " + label : ""),
      tally = tallies.get(name) ?? emptyTally();
    tallies.set(name, tally);
    tally.cases++;
    if (!c.count && !runsAlone(reference, c, caseState(c, random))) {
      refuse(tally, runs.has(c.start));
      continue;
    }
    const run = runs.get(c.start);
    for (let k = 0; k < options.states; k++) {
      const state = caseState(c, random),
        expected = reference.run(c.start, c.end, c.count, state);
      if (!tallyCase(tally, c, state, expected, run?.(state))) break;
    }
  }
  reference.close();
  return tallies;
}
/** An IT block hides an encoding Unicorn refuses whenever its condition fails. */
function runsAlone(reference: ReferenceCpu, c: Case, state: CpuState): boolean {
  return reference.run(c.start + HALF_BYTES, c.end, 1, state).pc !== REFUSED;
}
const emptyTally = (): Tally => ({
  cases: 0,
  refused: 0,
  unchecked: 0,
  unsupported: 0,
  wrong: 0,
  examples: [],
});

function refuse(tally: Tally, translated: boolean): void {
  tally.refused++;
  if (translated) tally.unchecked++;
}
/** Records one comparison; false when more states of the case would not tell more. */
function tallyCase(
  tally: Tally,
  c: Case,
  state: CpuState,
  expected: Outcome,
  actual: Outcome | undefined,
): boolean {
  const note = (lines: readonly string[]) => {
    if (tally.examples.length < EXAMPLES) tally.examples.push(describe(c, state, lines));
  };
  if (expected.pc === REFUSED) {
    refuse(tally, !!actual);
    return false;
  }
  if (!actual) {
    tally.unsupported++;
    note(["unsupported"]);
    return false;
  }
  const lines = differences(expected, actual, DataStart);
  if (!lines.length) return true;
  tally.wrong++;
  note(lines);
  return false;
}

const Default = { Seed: 1, Encodings: 3000, States: 4, ReportLines: 100 } as const;
/** `RETROVE_DIFFERENTIAL=rounds` repeats every comparison with that many further seeds. */
const rounds = Number(process.env["RETROVE_DIFFERENTIAL"] ?? 1);
const TIMEOUT_PER_ROUND = 60_000;

/** Lists what a run could not compare. */
function reportRefused(title: string, tallies: readonly (readonly [string, Tally])[]): void {
  const sum = (key: "cases" | "refused" | "unchecked", of = tallies) =>
    of.reduce((all, [, tally]) => all + tally[key], 0);
  const names = [...new Set(tallies.filter(([, t]) => t.unchecked).map(([name]) => name))];
  console.info(
    `${title}: ${sum("cases")} encodings, ${sum("refused")} refused by Unicorn, ` +
      `${sum("unchecked")} of these translated without a check`,
    ...names.map((name) => {
      const own = tallies.filter(([other]) => other === name);
      return `\n  ${name}: ${sum("unchecked", own)} of ${sum("cases", own)}`;
    }),
  );
}

/**
 * Declares a test that runs generated encodings of `forms` as translated code and on Unicorn from the same registers,
 * flags, vector registers and memory, and expects the same outcome. The tables avoid encodings the manual leaves
 * UNPREDICTABLE. Encodings Unicorn does not run cannot be compared; a run started by hand lists them. With `simd`
 * false it compares the code for engines without WebAssembly SIMD.
 */
export function compareWithUnicorn(title: string, forms: readonly Form[], simd = true): void {
  const encodings = Math.ceil(Default.Encodings / forms.length),
    states = Default.States;
  test(
    title,
    async () => {
      const all: (readonly [string, Tally])[] = [];
      for (let seed = Default.Seed; seed < Default.Seed + rounds; seed++)
        all.push(...(await runDifferential({ forms, seed, encodings, states, simd })));
      if (process.env["RETROVE_DIFFERENTIAL"]) reportRefused(title, all);
      const lines = all.flatMap(([name, { cases, wrong, unsupported, examples }]) =>
        wrong || unsupported
          ? [`${name}: ${wrong} wrong, ${unsupported} unsupported of ${cases}`, ...examples]
          : [],
      );
      expect(lines.slice(0, Default.ReportLines)).toEqual([]);
    },
    TIMEOUT_PER_ROUND * rounds,
  );
}
