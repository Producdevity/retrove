import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';

const Phase = {
  0x7000: 'viewWillAppear:', 0x7010: 'viewDidAppear:', 0x7020: 'viewWillDisappear:', 0x7030: 'viewDidDisappear:',
};
async function screens(t) {
  const calls = [];
  const x = await fixture(t, (pc, args) => { calls.push([Phase[pc], args[0]]); return 0; });
  const screen = x.instance('Screen', Object.entries(Phase).map(([pc, name]) => [name, Number(pc)]), [], x.cls('UIViewController'));
  x.install({__objc_classlist: [screen]});
  const make = async cls => x.send(await x.send(cls, 'alloc'), 'init');
  const heard = self => calls.splice(0).map(([name, receiver]) => { assert.equal(receiver, self); return name; });
  return {...x, calls, heard, window: await make(x.cls('UIWindow')), plain: () => make(x.cls('UIView')), screen: () => make(screen)};
}
const Shown = ['viewWillAppear:', 'viewDidAppear:'], Hidden = ['viewWillDisappear:', 'viewDidDisappear:'];

test('a root controller appears once, when its window becomes key', async t => {
  const x = await screens(t), root = await x.screen();
  await x.send(x.window, 'setRootViewController:', root);
  assert.deepEqual(x.calls, []);
  await x.send(x.window, 'makeKeyAndVisible');
  assert.deepEqual(x.heard(root), Shown);
  await x.send(x.window, 'makeKeyAndVisible');
  assert.deepEqual(x.calls, []);
});
test('a controller hears when its view enters and leaves the window inside another view', async t => {
  const x = await screens(t), controller = await x.screen(), holder = await x.plain();
  const view = await x.send(controller, 'view');
  await x.send(x.window, 'makeKeyAndVisible');
  await x.send(holder, 'addSubview:', view);
  assert.deepEqual(x.calls, []);
  await x.send(x.window, 'insertSubview:atIndex:', holder, 0);
  assert.deepEqual(x.heard(controller), Shown);
  await x.send(holder, 'addSubview:', view);
  assert.deepEqual(x.calls, []);
  await x.send(holder, 'removeFromSuperview');
  assert.deepEqual(x.heard(controller), Hidden);
});
test('a presented controller hears each change once', async t => {
  const x = await screens(t), root = await x.screen(), sheet = await x.screen();
  await x.send(x.window, 'setRootViewController:', root);
  await x.send(x.window, 'makeKeyAndVisible');
  x.calls.length = 0;
  await x.send(root, 'presentModalViewController:animated:', sheet, 0);
  assert.deepEqual(x.heard(sheet), Shown);
  await x.send(root, 'dismissModalViewControllerAnimated:', 0);
  assert.deepEqual(x.heard(sheet), Hidden);
});
