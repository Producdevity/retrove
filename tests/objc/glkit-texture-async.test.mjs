import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fakeGl} from './glkit-gl.mjs';
import {cgbiPng} from './glkit-images.mjs';

const Guest = {Launch: 0x6ff0};

/** Runs an app so the main run loop pumps the loader's deferred work. */
async function app(t) {
  const stop = new AbortController(), state = {};
  const x = await fixture(t, async (pc, args) => {
    if (pc !== Guest.Launch) return 0;
    const context = await x.send(await x.send(x.cls('EAGLContext'), 'alloc'), 'initWithAPI:', 2);
    await x.send(x.cls('EAGLContext'), 'setCurrentContext:', context);
    state.window = await x.send(await x.send(x.cls('UIWindow'), 'alloc'), 'init');
    await x.send(state.window, 'makeKeyAndVisible');
    return 1;
  }, new Map(), {}, {graphics: () => ({canvas: Object.assign(new EventTarget(), {style: {}})}), signal: stop.signal});
  const values = guestValues(x), gl = fakeGl(x);
  x.objc.attachGraphicsCalls(gl.invoke);
  const delegate = x.instance('Observer', [['application:didFinishLaunchingWithOptions:', Guest.Launch]]);
  x.install({'__objc_classlist': [delegate]});
  const running = x.f('_UIApplicationMain', 1, 0, 0, await values.str('Observer')).catch(error => { if (!stop.signal.aborted) throw error; });
  t.onTestFinished(async () => { stop.abort(); await running; });
  const turn = () => Promise.race([running, new Promise(resolve => setTimeout(resolve, 120))]);
  await turn();
  return {x, values, gl, turn};
}

test('async loads finish on a later turn and enqueue the handler with the info or the error', async t => {
  const {x, values, turn} = await app(t);
  const delivered = [], block = x.heap.zero(20), queue = 0x1234;
  x.objc.setDispatch({copy: async value => value, release: async () => {}, pollMain: async () => {}, enqueue: async (target, handler, args, done) => { delivered.push({target, handler, args, done}); }});
  const loadData = async (bytes, target) => {
    const pointer = x.heap.zero(Math.max(bytes.length, 1));
    x.cpu.write(pointer, bytes);
    const data = await x.send(x.cls('NSData'), 'dataWithBytes:length:', pointer, bytes.length);
    const loader = await x.send(await x.send(x.cls('GLKTextureLoader'), 'alloc'), 'initWithSharegroup:', 0);
    await x.send(loader, 'textureWithContentsOfData:options:queue:completionHandler:', data, 0, target, block);
  };
  await loadData(cgbiPng(2, 1, [1, 2, 3, 255, 4, 5, 6, 255]), queue);
  assert.equal(delivered.length, 0);
  await turn();
  assert.equal(delivered.length, 1);
  const [{target, handler, args: [info, error]}] = delivered;
  assert.deepEqual([target, handler, error], [queue, block, 0]);
  assert.equal(await x.send(info, 'width'), 2);
  await delivered[0].done();
  assert.equal(x.heap.live.has(info), false);
  await loadData(new Uint8Array(0), 0);
  await turn();
  assert.equal(delivered.length, 2);
  assert.deepEqual([delivered[1].target, delivered[1].args[0]], [0, 0]);
  assert.equal(await x.send(delivered[1].args[1], 'code'), 1);
  assert.ok(values);
});
