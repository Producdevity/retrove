import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';

const Phase = {
  0x7000: 'viewWillAppear:', 0x7010: 'viewDidAppear:', 0x7020: 'viewWillDisappear:', 0x7030: 'viewDidDisappear:',
};
async function screens(t) {
  const calls = [], during = new Map();
  const x = await fixture(t, (pc, args) => { calls.push([Phase[pc], args[0]]); return during.get(Phase[pc])?.(args[0]) ?? 0; });
  const screen = x.instance('Screen', Object.entries(Phase).map(([pc, name]) => [name, Number(pc)]), [], x.cls('UIViewController'));
  x.install({__objc_classlist: [screen]});
  const make = async cls => x.send(await x.send(cls, 'alloc'), 'init');
  const heard = self => calls.splice(0).map(([name, receiver]) => { assert.equal(receiver, self); return name; });
  return {...x, calls, during, heard, window: await make(x.cls('UIWindow')), plain: () => make(x.cls('UIView')), screen: () => make(screen)};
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
test('an app that repeats a removal or dismissal it hears of does not let go of anything twice', async t => {
  const x = await screens(t), root = await x.screen(), sheet = await x.screen(), nested = await x.screen();
  await x.send(x.window, 'setRootViewController:', root);
  await x.send(x.window, 'makeKeyAndVisible');
  const count = self => x.send(self, 'retainCount'), before = [await count(sheet), await count(nested)];
  await x.send(root, 'presentModalViewController:animated:', sheet, 0);
  await x.send(sheet, 'presentModalViewController:animated:', nested, 0);
  x.during.set('viewDidDisappear:', self => self === nested ? x.send(root, 'dismissModalViewControllerAnimated:', 0) : 0);
  await x.send(root, 'dismissModalViewControllerAnimated:', 0);
  assert.deepEqual([await count(sheet), await count(nested)], before);
  const controller = await x.screen(), view = await x.send(controller, 'view'), held = await count(view);
  await x.send(x.window, 'addSubview:', view);
  x.during.set('viewWillDisappear:', () => x.send(view, 'removeFromSuperview'));
  await x.send(view, 'removeFromSuperview');
  assert.equal(await count(view), held);
});
test('a window shows the root controller that the app chose last, even while the one before goes away', async t => {
  const x = await screens(t), [first, second, third] = [await x.screen(), await x.screen(), await x.screen()];
  const count = self => x.send(self, 'retainCount'), shown = async self => x.send(await x.send(self, 'view'), 'superview');
  await x.send(x.window, 'setRootViewController:', first);
  await x.send(x.window, 'makeKeyAndVisible');
  const held = await count(first);
  x.during.set('viewDidDisappear:', async self => { if (self === first) await x.send(x.window, 'setRootViewController:', third); });
  await x.send(x.window, 'setRootViewController:', second);
  assert.equal(await x.send(x.window, 'rootViewController'), third);
  assert.deepEqual([await shown(first), await shown(second), await shown(third)], [0, 0, x.window]);
  assert.deepEqual([await count(first), await count(second), await count(third)], [held - 1, held - 1, held]);
});
