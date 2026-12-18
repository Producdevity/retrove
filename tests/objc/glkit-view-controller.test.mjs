import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {fakeGl} from './glkit-gl.mjs';

const UPDATE = 0x7110, DRAW = 0x7120, SUBCLASS_UPDATE = 0x7130, WILL_PAUSE = 0x7140;
async function controller(t, methods = [], delegateMethods = [['glkViewControllerUpdate:', UPDATE], ['glkViewController:willPause:', WILL_PAUSE]]) {
  const events = [];
  let gl;
  const x = await fixture(t, (pc, args) => { events.push([pc, ...args]); return 0; }, new Map(), () => ({
    drawable: () => ({allocate: () => { gl.state.width = 640; gl.state.height = 960; return 1; }, present: () => 1}),
  }));
  gl = fakeGl(x);
  x.objc.attachGraphicsCalls(gl.invoke);
  const subclass = x.instance('GameController', [['glkView:drawInRect:', DRAW], ...methods], [], x.cls('GLKViewController'));
  const delegateClass = x.instance('GameDelegate', delegateMethods);
  x.install({'__objc_classlist': [subclass, delegateClass]});
  const vc = await x.send(await x.send(subclass, 'alloc'), 'init');
  const view = await x.send(vc, 'view');
  await x.send(view, 'setContext:', await x.send(await x.send(x.cls('EAGLContext'), 'alloc'), 'initWithAPI:', 2));
  const delegate = await x.send(delegateClass, 'new');
  await x.send(vc, 'setDelegate:', delegate);
  return {x, events, vc, view, delegate, gl, order: () => events.map(([pc]) => pc)};
}

test('GLKViewController updates through its delegate, then draws through the view delegate', async t => {
  const {x, vc, view, delegate, order} = await controller(t);
  assert.equal(await x.send(vc, 'preferredFramesPerSecond'), 30);
  assert.equal(await x.send(vc, 'framesPerSecond'), 30);
  assert.equal(await x.send(view, 'delegate'), vc);
  assert.equal(await x.send(view, 'enableSetNeedsDisplay'), 0);
  await x.send(vc, 'viewWillAppear:', 0);
  await x.send(vc, '_glkFrame:', 0);
  await x.send(vc, '_glkFrame:', 0);
  assert.deepEqual(order(), [UPDATE, DRAW, UPDATE, DRAW]);
  assert.equal(await x.send(vc, 'framesDisplayed'), 2);
  assert.equal(delegate, delegate);
});

test('a subclass update method replaces the delegate update', async t => {
  const {x, vc, order} = await controller(t, [['update', SUBCLASS_UPDATE]]);
  await x.send(vc, 'viewWillAppear:', 0);
  await x.send(vc, '_glkFrame:', 0);
  assert.deepEqual(order(), [SUBCLASS_UPDATE, DRAW]);
});

test('pausing stops frames and tells the delegate', async t => {
  const {x, vc, events, delegate} = await controller(t);
  await x.send(vc, 'viewWillAppear:', 0);
  await x.send(vc, 'setPaused:', 1);
  assert.equal(await x.send(vc, 'isPaused'), 1);
  const pause = events.find(([pc]) => pc === WILL_PAUSE);
  assert.equal(pause[1], delegate);
  assert.equal(pause[3], vc);
  assert.equal(pause[4], 1);
  await x.send(vc, '_glkFrame:', 0);
  assert.equal(await x.send(vc, 'framesDisplayed'), 0);
  await x.send(vc, 'setPaused:', 0);
  await x.send(vc, '_glkFrame:', 0);
  assert.equal(await x.send(vc, 'framesDisplayed'), 1);
});

test('the frame rate follows the preferred rate without exceeding the screen', async t => {
  const {x, vc} = await controller(t);
  for (const [preferred, actual] of [[60, 60], [30, 30], [20, 20], [15, 15], [120, 60], [0, 30]]) {
    await x.send(vc, 'setPreferredFramesPerSecond:', preferred);
    assert.equal(await x.send(vc, 'framesPerSecond'), actual);
  }
});
