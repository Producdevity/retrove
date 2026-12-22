import {beforeAll, test, vi} from 'vite-plus/test';
import {bundleNodeWorker} from '../../src/runtime/cpu/worker/testing/node-port.ts';
import {app, run, summary} from './harness.mjs';

/**
 * Loading and stutter benchmark on a generated app; runs only with RETROVE_BENCH set:
 *   RETROVE_BENCH=1 npx vp test run tests/loading/benchmark.test.mjs
 * RETROVE_BENCH=load,wait,busy,frames,budget picks scenarios (all for every one); each stays under a minute.
 */
const which = (process.env.RETROVE_BENCH ?? '').split(',');
const enabled = which[0] !== '';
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
};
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
  if (enabled) bundle = await bundleNodeWorker(new URL('../../src/runtime/cpu/worker/execution-core.ts', import.meta.url), 'serveExecution');
}, 60_000);

for (const [name, {program: options, codeBudget = 0}] of Object.entries(SCENARIOS))
  test.skipIf(!enabled || (!which.includes('1') && !which.includes('all') && !which.includes(name)))(`benchmark: ${name}`, async () => {
    const {built, blob} = app(options);
    const rows = {};
    budget.bytes = codeBudget;
    const modes = {
      'one thread': {},
      'workers, main translates': {bundle, settings: {'retrove.workerTranslation': 'off'}},
      'workers translate': {bundle},
    };
    for (const [mode, setup] of Object.entries(modes)) {
      process.stderr.write(`mode ${mode}\n`);
      const measured = await run(blob, setup);
      rows[mode] = summary(measured);
    }
    const columns = Object.keys(rows['one thread']);
    const lines = [`${name}: ${built.functions} functions, ${built.instructions} instructions`,
      ['mode', ...columns].join('\t'), ...Object.entries(rows).map(([mode, row]) => [mode, ...columns.map(c => row[c])].join('\t'))];
    process.stderr.write(lines.join('\n') + '\n\n');
  }, 300_000);
