import {beforeAll, test, vi} from 'vite-plus/test';
import {bundleNodeWorker} from '../../src/runtime/cpu/worker/testing/node-port.ts';
import {app, run, summary} from './harness.mjs';

/**
 * Loading and stutter benchmark on a generated app; runs only with RETROVE_BENCH set:
 *   RETROVE_BENCH=1 npx vp test run tests/loading/benchmark.test.mjs
 * RETROVE_BENCH=load,wait,busy,frames,budget,flush,half,wide,most,tight picks scenarios (all for every one); each stays under a minute.
 */
const which = (process.env.RETROVE_BENCH ?? '').split(',');
const enabled = which[0] !== '';
/** Reclaiming spread over frames (the default), every step at once, and a full flush instead. */
const RECLAIM_MODES = ['one thread', 'one thread, at once', 'one thread, full flush'];
const LOAD = {workers: 3, perThread: 250, shared: 150, chain: 3, size: 40, frames: 0};
const SCENARIOS = {
  load: {program: LOAD},
  /** The main thread only waits for the loading threads. */
  wait: {program: {...LOAD, mainWork: 'wait'}},
  /** The main thread draws frames while the other threads load. */
  busy: {program: {...LOAD, mainWork: 'frames', mainFrames: 1500}},
  frames: {program: {workers: 3, perThread: 4, shared: 2, chain: 2, size: 12, frames: 400}},
  /** A code budget a quarter of what the load translates, so it is flushed several times. */
  budget: {program: {...LOAD, frames: 0}, codeBudget: 3 << 20},
  /**
   * One thread keeps calling the same code while new code streams in, past a budget a fifth of
   * the whole: what dropping code that is still in use costs.
   */
  flush: {program: {workers: 0, perThread: 2000, shared: 100, chain: 3, size: 40, rounds: 20, mainWork: 'load'},
    codeBudget: 5 << 20, modes: RECLAIM_MODES},
  /** The same with about half the budget in use all along. */
  half: {program: {workers: 0, perThread: 2000, shared: 225, chain: 3, size: 40, rounds: 20, mainWork: 'load'},
    codeBudget: 5 << 20, modes: RECLAIM_MODES},
  /** The same with three times the code in use all along, about two thirds of the budget. */
  wide: {program: {workers: 0, perThread: 2000, shared: 300, chain: 3, size: 40, rounds: 20, mainWork: 'load'},
    codeBudget: 5 << 20, modes: RECLAIM_MODES},
  /** The same with about 70% of the budget in use all along. */
  most: {program: {workers: 0, perThread: 2000, shared: 315, chain: 3, size: 40, rounds: 20, mainWork: 'load'},
    codeBudget: 5 << 20, modes: RECLAIM_MODES},
  /** The same with more code in use all along than the budget holds. */
  tight: {program: {workers: 0, perThread: 2000, shared: 600, chain: 3, size: 40, rounds: 20, mainWork: 'load'},
    codeBudget: 5 << 20, modes: RECLAIM_MODES},
};
/** Runs per mode (RETROVE_BENCH_REPEAT); each column reports its median. */
const REPEAT = Number(process.env.RETROVE_BENCH_REPEAT ?? 1);
function median(runs) {
  const middle = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  return Object.fromEntries(Object.keys(runs[0]).map(key => [key, middle(runs.map(run => run[key] ?? 0))]));
}
const budget = vi.hoisted(() => ({bytes: 0}));
vi.mock('../../src/runtime/memory/device-budget.ts', async original => {
  const actual = await original();
  return {...actual, deviceBudget: (...args) => {
    const measured = actual.deviceBudget(...args);
    return budget.bytes ? {...measured, codeBytes: budget.bytes} : measured;
  }};
});

let bundle = '';
beforeAll(async () => {
  if (enabled) bundle = await bundleNodeWorker(new URL('../../src/runtime/cpu/worker/serve-execution.ts', import.meta.url), 'serveExecution');
}, 60_000);

for (const [name, {program: options, codeBudget = 0, modes: only}] of Object.entries(SCENARIOS))
  test.skipIf(!enabled || (!which.includes('1') && !which.includes('all') && !which.includes(name)))(`benchmark: ${name}`, async () => {
    const {built, blob} = app(options);
    const rows = {};
    budget.bytes = codeBudget;
    const modes = Object.fromEntries(Object.entries({
      'one thread': {},
      'one thread, full flush': {settings: {'retrove.codeReclaim': 'off'}},
      'one thread, at once': {settings: {'retrove.codeReclaimTuning': 'once'}},
      'workers, main translates': {bundle, settings: {'retrove.workerTranslation': 'off'}},
      'workers translate': {bundle},
    }).filter(([mode]) => (only ? only.includes(mode) : !mode.startsWith('one thread, '))));
    // Modes alternate run by run, so drift in the machine's speed reaches each alike.
    const runs = Object.fromEntries(Object.keys(modes).map(mode => [mode, []]));
    for (let k = 0; k < REPEAT; k++)
      for (const [mode, setup] of Object.entries(modes)) runs[mode].push(summary(await run(blob, setup)));
    for (const mode of Object.keys(modes)) rows[mode] = median(runs[mode]);
    const columns = Object.keys(rows['one thread']);
    const lines = [`${name}: ${built.functions} functions, ${built.instructions} instructions`,
      ['mode', ...columns].join('\t'), ...Object.entries(rows).map(([mode, row]) => [mode, ...columns.map(c => row[c])].join('\t'))];
    process.stderr.write(lines.join('\n') + '\n\n');
  }, 300_000);
