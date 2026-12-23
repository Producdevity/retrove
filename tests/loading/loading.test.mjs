import {beforeAll, expect, test} from 'vite-plus/test';
import {bundleNodeWorker} from '../../src/runtime/cpu/worker/testing/node-port.ts';
import {app, malformedReplies, malformedRequests, refusingTranslations, run, summary} from './harness.mjs';

/** A small generated load: three worker threads call the same new code while the main thread waits. */
const LOAD = {workers: 3, perThread: 30, shared: 40, chain: 3, size: 24, frames: 20, mainWork: 'wait'};

let bundle = '';
beforeAll(async () => {
  bundle = await bundleNodeWorker(new URL('../../src/runtime/cpu/worker/serve-execution.ts', import.meta.url), 'serveExecution');
}, 60_000);

test('worker threads load the same code to the same result, whoever translates it', async () => {
  const {blob} = app(LOAD);
  const alone = summary(await run(blob));
  const mainTranslates = summary(await run(blob, {bundle, settings: {'retrove.workerTranslation': 'off'}}));
  const workersTranslate = summary(await run(blob, {bundle}));
  const refused = summary(await run(blob, {bundle, wrap: refusingTranslations}));
  const badRequests = summary(await run(blob, {bundle, wrap: malformedRequests}));
  const badReplies = summary(await run(blob, {bundle, wrap: malformedReplies}));
  const failures = [refused, badRequests, badReplies];
  for (const result of [mainTranslates, workersTranslate, ...failures]) expect(result.exit).toBe(alone.exit);
  expect(mainTranslates).toMatchObject({workerTranslations: 0, workerTranslationErrors: 0, workerModules: 0});
  expect(workersTranslate.workerTranslations).toBeGreaterThan(0);
  expect(workersTranslate.workerModules).toBe(workersTranslate.workerTranslations);
  for (const result of failures) {
    expect(result.workerTranslations).toBe(0);
    expect(result.workerModules).toBe(0);
    expect(result.workerTranslationErrors).toBeGreaterThan(0);
  }
}, 180_000);
