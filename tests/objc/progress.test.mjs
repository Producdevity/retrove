import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp, Guest} from './service-app.mjs';
import {doubleFromBigInt} from '../../src/runtime/ios/abi/scalars.ts';

async function setup(t) {
  const x = await serviceApp(t);
  const P = x.cls('NSProgress');
  const count = async (p, selector) => x.send(p, selector);
  const fraction = async p => doubleFromBigInt(await x.send(p, 'fractionCompleted'));
  const progress = async total => x.send(P, 'progressWithTotalUnitCount:', total, 0);
  return {...x, P, count, fraction, progress};
}

test('NSProgress tracks unit counts and the fraction completed', async t => {
  const x = await setup(t);
  const p = await x.progress(10);
  assert.equal(await x.count(p, 'totalUnitCount'), 10n);
  assert.equal(await x.send(p, 'isIndeterminate'), 0);
  await x.send(p, 'setCompletedUnitCount:', 4, 0);
  assert.equal(await x.fraction(p), 0.4);
  assert.equal(await x.text(await x.send(p, 'localizedDescription')), '40% completed');
  assert.equal(await x.send(p, 'isFinished'), 0);
  await x.send(p, 'setCompletedUnitCount:', 10, 0);
  assert.equal(await x.send(p, 'isFinished'), 1);
  await x.send(p, 'setTotalUnitCount:', -1, -1);
  assert.equal(await x.send(p, 'isIndeterminate'), 1);
  assert.equal(await x.fraction(p), 0);
});

test('child progresses feed their parent through the current progress stack', async t => {
  const x = await setup(t);
  const parent = await x.progress(10);
  assert.equal(await x.send(x.P, 'currentProgress'), 0);
  await x.send(parent, 'becomeCurrentWithPendingUnitCount:', 6, 0);
  assert.equal(await x.send(x.P, 'currentProgress'), parent);
  const child = await x.progress(4);
  await x.send(parent, 'resignCurrent');
  assert.equal(await x.send(x.P, 'currentProgress'), 0);
  await x.send(child, 'setCompletedUnitCount:', 2, 0);
  assert.equal(await x.fraction(parent), 0.3);
  await x.send(child, 'setCompletedUnitCount:', 4, 0);
  assert.equal(await x.count(parent, 'completedUnitCount'), 6n);
  assert.equal(await x.fraction(parent), 0.6);
});

test('cancel and pause run their handlers once and reach children', async t => {
  const x = await setup(t);
  const parent = await x.progress(2);
  await x.send(parent, 'becomeCurrentWithPendingUnitCount:', 2, 0);
  const child = await x.progress(2);
  await x.send(parent, 'resignCurrent');
  const [cancelled, paused] = [x.block(), x.block()];
  await x.send(child, 'setCancellationHandler:', cancelled.pointer);
  await x.send(parent, 'setPausingHandler:', paused.pointer);
  assert.equal(await x.send(parent, 'isCancellable'), 1);
  await x.send(parent, 'cancel');
  await x.send(parent, 'cancel');
  await x.send(parent, 'pause');
  assert.equal(await x.send(child, 'isCancelled'), 1);
  assert.equal(await x.send(parent, 'isPaused'), 1);
  const blocks = x.calls.filter(([pc]) => pc === Guest.Block).map(([, args]) => args[0]);
  assert.deepEqual(blocks, [cancelled.pointer, paused.pointer]);
});

test('NSProgress keeps its kind, descriptions and user info', async t => {
  const x = await setup(t);
  const p = await x.send(await x.send(x.P, 'alloc'), 'initWithParent:userInfo:', 0, 0);
  await x.send(p, 'setKind:', await x.str('NSProgressKindFile'));
  assert.equal(await x.text(await x.send(p, 'kind')), 'NSProgressKindFile');
  await x.send(p, 'setLocalizedDescription:', await x.str('Copying'));
  assert.equal(await x.text(await x.send(p, 'localizedDescription')), 'Copying');
  await x.send(p, 'setUserInfoObject:forKey:', await x.number(7), await x.str('NSProgressFileTotalCountKey'));
  const info = await x.send(p, 'userInfo');
  assert.equal(await x.send(info, 'count'), 1);
  assert.equal(await x.send(await x.send(info, 'objectForKey:', await x.str('NSProgressFileTotalCountKey')), 'intValue'), 7);
  await x.send(p, 'setUserInfoObject:forKey:', 0, await x.str('NSProgressFileTotalCountKey'));
  assert.equal(await x.send(await x.send(p, 'userInfo'), 'count'), 0);
});
