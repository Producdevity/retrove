import {test, vi} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {readString} from '../../src/runtime/memory/guest-memory.ts';
import {ApplicationClosing} from '../../src/runtime/ios/uikit/application/closing.ts';

test('closing an app sends it to the background before it stops', async t => {
  const closing = new ApplicationClosing(), controller = new AbortController(), calls = [];
  const callback = {launched:0x4500, tick:0x4520, event:0x4540};
  vi.stubGlobal('document', Object.assign(new EventTarget(), {hidden:false})); t.onTestFinished(() => vi.unstubAllGlobals());
  let ticks = 0, closed;
  const x = await fixture(t, async (pc, args) => {
    if (pc === callback.tick) { if (++ticks === 1) closed = closing.request().then(() => controller.abort(new Error('App closed'))); return; }
    calls.push(readString(x.cpu, args[1]));
    if (pc === callback.launched)
      await x.send(x.cls('NSTimer'), 'scheduledTimerWithTimeInterval:target:selector:userInfo:repeats:', 0, 0, args[0], x.sel('tick:'), 0, 1);
  }, undefined, {closing}, {signal:controller.signal});
  x.install({'__objc_classlist':[x.instance('ClosingDelegate', [
    ['applicationDidBecomeActive:', callback.launched], ['tick:', callback.tick],
    ['applicationWillResignActive:', callback.event], ['applicationDidEnterBackground:', callback.event],
  ])]});
  await closing.request();
  const name = await x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string('ClosingDelegate'));
  await assert.rejects(async () => x.f('_UIApplicationMain', 0, 0, 0, name), /App closed/);
  await closed;
  assert.deepEqual(calls, ['applicationDidBecomeActive:', 'applicationWillResignActive:', 'applicationDidEnterBackground:']);
  assert.equal(ticks, 1);
});
