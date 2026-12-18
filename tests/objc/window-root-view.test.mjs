import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';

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
