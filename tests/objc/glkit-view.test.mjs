import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {fakeGl} from './glkit-gl.mjs';
import {imageRows} from '../../src/runtime/ios/glkit/snapshot.ts';
import {coreGraphics} from '../../src/runtime/graphics/core-graphics/coregraphics.ts';
import {floatBits} from '../../src/runtime/ios/abi/scalars.ts';

const DRAW_RECT = 0x7010, DELEGATE_DRAW = 0x7020;
const RENDERBUFFER = 0x8d41, DEPTH_COMPONENT24 = 0x81a6;
async function glkView(t) {
  const guestCalls = [], presents = [];
  let gl;
  const x = await fixture(t, (pc, args) => { guestCalls.push([pc, ...args]); return 0; }, new Map(), () => ({
    drawable: () => ({
      allocate: () => { gl.state.width = 640; gl.state.height = 960; return 1; },
      present: (target) => { presents.push(target); return 1; },
    }),
  }));
  gl = fakeGl(x);
  x.objc.attachGraphicsCalls(gl.invoke);
  const context = await x.send(await x.send(x.cls('EAGLContext'), 'alloc'), 'initWithAPI:', 2);
  const make = async (cls) => x.send(await x.send(cls, 'alloc'), 'initWithFrame:context:', 0, 0, floatBits(320), floatBits(480), context);
  return {x, gl, guestCalls, presents, context, make};
}

test('GLKView makes a drawable on its context and draws through drawRect:', async t => {
  const {x, gl, guestCalls, presents, context, make} = await glkView(t);
  const subclass = x.instance('DrawingView', [['drawRect:', DRAW_RECT]], [], x.cls('GLKView'));
  x.install({'__objc_classlist': [subclass]});
  const view = await make(subclass);
  assert.equal(await x.send(view, 'context'), context);
  assert.equal(await x.send(view, 'enableSetNeedsDisplay'), 1);
  await x.send(view, 'setDrawableDepthFormat:', 2);
  await x.send(view, 'display');
  assert.ok(guestCalls.some(([pc]) => pc === DRAW_RECT), 'drawRect: ran');
  assert.equal(x.objc.graphicsContext(), context);
  assert.equal(gl.named('_glGenFramebuffers').length, 1);
  assert.deepEqual(gl.named('_glRenderbufferStorage')[0].slice(1, 3), [RENDERBUFFER, DEPTH_COMPONENT24]);
  assert.equal(presents.length, 1);
  await x.send(view, 'display');
  assert.equal(gl.named('_glGenFramebuffers').length, 1, 'the drawable is reused');
  assert.equal(presents.length, 2);
});

test('GLKView draws through its delegate when drawRect: is not overridden', async t => {
  const {x, guestCalls, make} = await glkView(t);
  const delegateClass = x.instance('ViewDelegate', [['glkView:drawInRect:', DELEGATE_DRAW]]);
  x.install({'__objc_classlist': [delegateClass]});
  const delegate = await x.send(delegateClass, 'new');
  const view = await make(x.cls('GLKView'));
  await x.send(view, 'setDelegate:', delegate);
  await x.send(view, 'display');
  const call = guestCalls.find(([pc]) => pc === DELEGATE_DRAW);
  assert.ok(call);
  assert.equal(call[1], delegate);
  assert.equal(call[3], view);
});

test('GLKView reports pixel dimensions from its bounds and scale, and rebuilds on a format change', async t => {
  const {x, gl, make} = await glkView(t);
  const view = await make(x.cls('GLKView'));
  const scale = 2;
  assert.equal(await x.send(view, 'drawableWidth'), Math.round(320 * scale));
  assert.equal(await x.send(view, 'drawableHeight'), Math.round(480 * scale));
  await x.send(view, 'bindDrawable');
  assert.equal(gl.named('_glGenFramebuffers').length, 1);
  await x.send(view, 'setDrawableStencilFormat:', 1);
  await x.send(view, 'bindDrawable');
  assert.equal(gl.named('_glGenFramebuffers').length, 2);
  assert.equal(gl.named('_glDeleteFramebuffers').length, 1);
  await x.send(view, 'deleteDrawable');
  assert.equal(gl.named('_glDeleteFramebuffers').length, 2);
});

test('a snapshot turns the rows the right way up and is opaque like its layer', () => {
  assert.deepEqual([...imageRows(new Uint8Array([1,2,3,4, 5,6,7,8]), 1, false)], [5,6,7,8, 1,2,3,4]);
  assert.deepEqual([...imageRows(new Uint8Array([1,2,3,4, 5,6,7,8]), 1, true)], [5,6,7,255, 1,2,3,255]);
});

test('GLKView draws once more for a snapshot and does not present it', async t => {
  const {x, gl, presents, make} = await glkView(t);
  x.objc.attachCoreGraphics(coreGraphics(x.cpu, x.heap, x.objc));
  const view = await make(x.cls('GLKView'));
  const image = await x.send(view, 'snapshot');
  assert.notEqual(image, 0);
  assert.deepEqual(gl.named('_glReadPixels')[0].slice(1, 5), [0, 0, 640, 960]);
  assert.equal(presents.length, 0);
  assert.equal(await x.send(image, 'scale'), floatBits(2));
});
