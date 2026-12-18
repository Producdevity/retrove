import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const EMPTY_LOAD_VIEW=0x5100;
test('a root controller may load no view and be shown once it sets one', async t => {
  const x = await fixture(t, pc => pc === EMPTY_LOAD_VIEW ? 0 : undefined);
  const made = x.f('_objc_allocateClassPair', x.cls('UIViewController'), x.heap.string('EmptyController'), 0);
  x.f('_class_addMethod', made, x.sel('loadView'), EMPTY_LOAD_VIEW, x.heap.string('v@:'));
  x.f('_objc_registerClassPair', made);
  const window = await x.send(await x.send(x.cls('UIWindow'), 'alloc'), 'init');
  const controller = await x.send(await x.send(made, 'alloc'), 'init');
  await x.send(window, 'setRootViewController:', controller);
  assert.equal(await x.send(window, 'rootViewController'), controller);
  assert.equal(await x.send(await x.send(window, 'subviews'), 'count'), 0);
  const view = await x.send(await x.send(x.cls('UIView'), 'alloc'), 'init');
  await x.send(controller, 'setView:', view);
  await x.send(window, 'makeKeyAndVisible');
  assert.equal(await x.send(view, 'superview'), window);
});
test('presenting without a key window shows nothing and skips the completion', async t => {
  const x = await fixture(t);
  const make = async name => x.send(await x.send(x.cls(name), 'alloc'), 'init');
  const presenter = await make('UIViewController'), presented = await make('UIViewController');
  await x.send(presenter, 'presentViewController:animated:completion:', presented, 0, 0);
  assert.equal(await x.send(presenter, 'presentedViewController'), 0);
});

test('a landscape interface turns a portrait root view and lays out its subviews', async t => {
  const x = await fixture(t, undefined, undefined, undefined, {info: {UISupportedInterfaceOrientations: ['UIInterfaceOrientationLandscapeLeft']}});
  const LandscapeLeft = 4, FlexibleSize = 2 | 16;
  const rect = async (pointer, name) => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', at, pointer, x.sel(name));
    return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
  };
  const view = async (frame, name = 'UIView') => x.send(await x.send(x.cls(name), 'alloc'), 'initWithFrame:', ...frame.map(floatBits));
  await x.send(await x.send(x.cls('UIApplication'), 'sharedApplication'), 'setStatusBarOrientation:', LandscapeLeft);
  const window = await view([0, 0, 320, 568], 'UIWindow');
  const root = await view([0, 0, 320, 568]), child = await view([0, 0, 320, 568]);
  await x.send(child, 'setAutoresizingMask:', FlexibleSize);
  await x.send(root, 'addSubview:', child);
  const controller = await x.send(await x.send(x.cls('UIViewController'), 'alloc'), 'init');
  await x.send(controller, 'setView:', root);
  await x.send(window, 'setRootViewController:', controller);
  assert.deepEqual(await rect(root, 'bounds'), [0, 0, 568, 320]);
  assert.deepEqual(await rect(child, 'bounds'), [0, 0, 568, 320]);
  assert.deepEqual(await rect(window, 'bounds'), [0, 0, 320, 568]);
});

test('a turned root view takes portrait frames in window space, as before iOS 8', async t => {
  const x = await fixture(t, undefined, undefined, undefined, {info: {UISupportedInterfaceOrientations: ['UIInterfaceOrientationLandscapeRight']}});
  const LandscapeRight = 3, FlexibleSize = 2 | 16, screen = [0, 0, 320, 568];
  const rect = async (pointer, name, ...args) => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret', at, pointer, x.sel(name), ...args);
    return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
  };
  const view = async (frame, name = 'UIView') => x.send(await x.send(x.cls(name), 'alloc'), 'initWithFrame:', ...frame.map(floatBits));
  await x.send(await x.send(x.cls('UIApplication'), 'sharedApplication'), 'setStatusBarOrientation:', LandscapeRight);
  const window = await view(screen, 'UIWindow');
  const root = await view(screen), child = await view(screen);
  await x.send(child, 'setAutoresizingMask:', FlexibleSize);
  await x.send(root, 'addSubview:', child);
  const controller = await x.send(await x.send(x.cls('UIViewController'), 'alloc'), 'init');
  await x.send(controller, 'setView:', root);
  await x.send(window, 'setRootViewController:', controller);
  await x.send(window, 'makeKeyAndVisible');
  await x.send(root, 'setFrame:', ...screen.map(floatBits));
  assert.deepEqual(await rect(root, 'bounds'), [0, 0, 568, 320]);
  assert.deepEqual(await rect(root, 'frame'), screen);
  assert.deepEqual(await rect(child, 'bounds'), [0, 0, 568, 320]);
  const [, , width, height] = await rect(child, 'convertRect:toView:', ...screen.map(floatBits), 0);
  assert.deepEqual([width, height], [568, 320]);
});
