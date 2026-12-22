import {expect, test, vi} from 'vite-plus/test';
import {app, run, summary} from './harness.mjs';

/** New code streams in while the same code keeps running, and frames sort with a guest comparator. */
const STREAM = {workers: 0, perThread: 300, shared: 30, chain: 3, size: 24, rounds: 10, frames: 30, mainWork: 'load'};
const SMALL_BUDGET = 1 << 20;

const budget = vi.hoisted(() => ({bytes: 0}));
vi.mock('../../src/runtime/memory/device-budget.ts', async original => {
  const actual = await original();
  return {...actual, deviceBudget: (...args) => {
    const measured = actual.deviceBudget(...args);
    return budget.bytes ? {...measured, codeBytes: budget.bytes} : measured;
  }};
});

test('code past a small budget is reclaimed or flushed without changing what the guest computes', async () => {
  const {blob} = app(STREAM);
  budget.bytes = 0;
  const unlimited = summary(await run(blob));
  budget.bytes = SMALL_BUDGET;
  const reclaimed = summary(await run(blob));
  const flushed = summary(await run(blob, {settings: {'retrove.codeReclaim': 'off'}}));
  budget.bytes = 0;
  expect(unlimited).toMatchObject({flushes: 0, reclaims: 0});
  expect(reclaimed.exit).toBe(unlimited.exit);
  expect(flushed.exit).toBe(unlimited.exit);
  expect(reclaimed.flushes).toBe(0);
  expect(reclaimed.reclaims).toBeGreaterThan(1);
  expect(reclaimed.rearmed).toBeGreaterThan(0);
  expect(flushed.flushes).toBeGreaterThan(1);
  expect(reclaimed.refetched).toBeLessThan(flushed.refetched);
}, 120_000);
