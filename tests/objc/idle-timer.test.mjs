import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {browser, controllerApp, press} from './gamecontroller/fixture.mjs';

/** The browser's screen wake locks; `held` counts those not released. */
function wakeLocks(t, refused) {
  const state = {held: 0, requests: 0};
  vi.stubGlobal('navigator', {wakeLock: {request: async () => {
    state.requests++;
    if (refused) throw refused;
    state.held++;
    const lock = Object.assign(new EventTarget(), {released: false});
    lock.release = async () => { if (!lock.released) { lock.released = true; state.held--; lock.dispatchEvent(new Event('release')); } };
    return lock;
  }}});
  t.onTestFinished(() => vi.unstubAllGlobals());
  return state;
}
const shared = async app => app.send(app.cls('UIApplication'), 'sharedApplication');

test('an app keeps the screen on while it disables the idle timer', async t => {
  const locks = wakeLocks(t), app = await controllerApp(t);
  const application = await shared(app);
  assert.equal(await app.send(application, 'isIdleTimerDisabled'), 0);
  assert.equal(locks.requests, 0);
  await app.send(application, 'setIdleTimerDisabled:', 1);
  await app.frames(2);
  assert.equal(await app.send(application, 'isIdleTimerDisabled'), 1);
  assert.deepEqual(locks, {held: 1, requests: 1});
  await app.send(application, 'setIdleTimerDisabled:', 0);
  await app.frames(2);
  assert.deepEqual(locks, {held: 0, requests: 1});
});

test('a controller keeps the screen on only once it is used', async t => {
  const locks = wakeLocks(t), gamepads = browser(), app = await controllerApp(t, {gamepads});
  const pad = gamepads.connect(0);
  pad.axes[0] = 0.12;
  press(pad, 3);
  await app.frames(3);
  assert.equal(locks.requests, 0, 'a controller that lies there is no activity, with a worn stick and a button held down');
  press(pad, 0);
  await app.frames(5);
  assert.deepEqual(locks, {held: 1, requests: 1});
  app.stop.abort();
  await app.running;
  assert.equal(locks.held, 0);
});

test('a refusal does not reach the app and is logged once', async t => {
  const locks = wakeLocks(t, new DOMException('Battery', 'NotAllowedError')), app = await controllerApp(t);
  const application = await shared(app);
  for (const disabled of [1, 0, 1, 0, 1]) {
    await app.send(application, 'setIdleTimerDisabled:', disabled);
    await app.frames(1);
  }
  assert.equal(await app.send(application, 'isIdleTimerDisabled'), 1);
  assert.equal(locks.requests, 3);
  assert.equal(app.diagnostics.filter(([, , message]) => message.includes('screen on')).length, 1);
});

test('an app that crashes lets the screen go off', async t => {
  const TICK = 0x4520, LAUNCHED = 0x4500, locks = wakeLocks(t);
  vi.stubGlobal('document', Object.assign(new EventTarget(), {hidden: false}));
  let held;
  const x = await fixture(t, async (pc, args) => {
    if (pc === TICK) { held = locks.held; throw new Error('Guest crash'); }
    await x.send(await x.send(x.cls('UIApplication'), 'sharedApplication'), 'setIdleTimerDisabled:', 1);
    await x.send(x.cls('NSTimer'), 'scheduledTimerWithTimeInterval:target:selector:userInfo:repeats:', 0, 0, args[0], x.sel('tick:'), 0, 1);
  });
  x.install({'__objc_classlist': [x.instance('Crashing', [['applicationDidBecomeActive:', LAUNCHED], ['tick:', TICK]])]});
  const name = await x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string('Crashing'));
  await assert.rejects(async () => x.f('_UIApplicationMain', 0, 0, 0, name), /Guest crash/);
  assert.deepEqual([held, locks.held], [1, 0]);
});
