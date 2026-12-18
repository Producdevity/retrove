import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const frame = values => values.map(floatBits);
const NAMES = new Map([[0x7000,'willMoveToParentViewController:'],[0x7010,'didMoveToParentViewController:'],[0x7020,'viewWillAppear:'],[0x7030,'viewDidAppear:']]);

async function setup(t) {
  const calls = [];
  const x = await fixture(t, (pc, args) => {
    const name = NAMES.get(pc);
    if (name) calls.push([name, args[0], args[2] ?? 0]);
    return 0;
  });
  const watched = x.instance('Watched', [['willMoveToParentViewController:',0x7000],['didMoveToParentViewController:',0x7010],['viewWillAppear:',0x7020],['viewDidAppear:',0x7030]], [], x.cls('UIViewController'));
  x.install({'__objc_classlist':[watched]});
  return {x, v: guestValues(x), calls, make: async () => x.send(await x.send(watched,'alloc'),'init')};
}

test('a container adds and removes children and tells them', async t => {
  const {x, v, calls, make} = await setup(t);
  const parent = await make(), child = await make();
  await x.send(parent,'addChildViewController:',child);
  assert.deepEqual(await v.list(await x.send(parent,'childViewControllers')), [child]);
  assert.equal(await x.send(child,'parentViewController'), parent);
  assert.deepEqual(calls, [['willMoveToParentViewController:',child,parent]]);
  await x.send(child,'didMoveToParentViewController:',parent);
  calls.length = 0;
  await x.send(child,'removeFromParentViewController');
  assert.deepEqual(calls, [['didMoveToParentViewController:',child,0]]);
  assert.deepEqual(await v.list(await x.send(parent,'childViewControllers')), []);
  assert.equal(await x.send(child,'parentViewController'), 0);
});

test('adding a controller to itself raises NSInvalidArgumentException', async t => {
  const {x, make} = await setup(t);
  const parent = await make();
  await assert.rejects(() => x.send(parent,'addChildViewController:',parent), /Can't add self/);
});

test('transitioning between children swaps their views', async t => {
  const {x, v, make} = await setup(t);
  const parent = await make(), first = await make(), second = await make();
  const root = await x.send(parent,'view');
  for (const child of [first, second]) await x.send(parent,'addChildViewController:',child);
  const from = await x.send(first,'view'), to = await x.send(second,'view');
  await x.send(root,'addSubview:',from);
  await x.send(parent,'transitionFromViewController:toViewController:duration:options:animations:completion:',first,second,0,0,0,0,0);
  assert.equal(await x.send(from,'superview'), 0);
  assert.equal(await x.send(to,'superview'), root);
  assert.equal(await x.send(first,'isViewLoaded'), 1);
});

test('view controller properties keep what an app sets and report defaults', async t => {
  const {x, v, make} = await setup(t);
  const controller = await make();
  assert.equal(await x.send(controller,'isEditing'), 0);
  await x.send(controller,'setEditing:animated:',1,0);
  assert.equal(await x.send(controller,'isEditing'), 1);
  assert.equal(await x.send(controller,'edgesForExtendedLayout'), 15);
  assert.equal(await x.send(controller,'automaticallyAdjustsScrollViewInsets'), 1);
  assert.equal(await x.send(controller,'shouldAutorotate'), 1);
  assert.equal(await x.send(controller,'shouldAutorotateToInterfaceOrientation:',1), 1);
  assert.equal(await x.send(controller,'shouldAutorotateToInterfaceOrientation:',3), 0);
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, controller, x.sel('contentSizeForViewInPopover'));
  assert.deepEqual([floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))], [320,1100]);
  await x.send(controller,'setPreferredContentSize:',floatBits(10),floatBits(20));
  await x.f('_objc_msgSend_stret', at, controller, x.sel('preferredContentSize'));
  assert.deepEqual([floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))], [10,20]);
  await x.send(controller,'setRestorationIdentifier:',await v.str('main'));
  assert.equal(await v.text(await x.send(controller,'restorationIdentifier')), 'main');
  const item = await x.send(controller,'editButtonItem');
  assert.equal(await x.send(controller,'editButtonItem'), item);
  assert.equal(await x.send(controller,'isViewLoaded'), 0);
  const go = await v.str('go');
  await assert.rejects(() => x.send(controller,'performSegueWithIdentifier:sender:',go,0), /no segue/);
});

test('appearance transitions run by hand reach the controller', async t => {
  const {x, calls, make} = await setup(t);
  const controller = await make();
  await x.send(controller,'beginAppearanceTransition:animated:',1,0);
  await x.send(controller,'endAppearanceTransition');
  assert.deepEqual(calls.map(call => call[0]), ['viewWillAppear:','viewDidAppear:']);
});

test('bars and bar items keep what an app sets', async t => {
  const {x, v} = await setup(t);
  const make = async name => x.send(await x.send(x.cls(name),'alloc'),'init');
  const bar = await make('UINavigationBar'), image = await make('UIView');
  await x.send(bar,'setBackIndicatorImage:',image);
  assert.equal(await x.send(bar,'backIndicatorImage'), image);
  await x.send(bar,'setBackgroundImage:forBarMetrics:',image,1);
  assert.equal(await x.send(bar,'backgroundImageForBarMetrics:',1), image);
  assert.equal(await x.send(bar,'backgroundImageForBarMetrics:',0), 0);
  await x.send(bar,'setTitleVerticalPositionAdjustment:forBarMetrics:',floatBits(3),0);
  assert.equal(await x.send(bar,'titleVerticalPositionAdjustmentForBarMetrics:',0), floatBits(3));
  const item = await x.send(await x.send(x.cls('UINavigationItem'),'alloc'),'initWithTitle:',await v.str('t'));
  const first = await make('UIBarButtonItem'), second = await make('UIBarButtonItem');
  await x.send(item,'setRightBarButtonItems:',await v.array([first, second]));
  assert.equal(await x.send(item,'rightBarButtonItem'), first);
  assert.deepEqual(await v.list(await x.send(item,'rightBarButtonItems')), [first, second]);
  const tab = await x.send(await x.send(x.cls('UITabBarItem'),'alloc'),'initWithTitle:image:selectedImage:',await v.str('a'),0,image);
  assert.equal(await x.send(tab,'selectedImage'), image);
  const at = x.heap.zero(8);
  await x.send(tab,'setTitlePositionAdjustment:',floatBits(1),floatBits(2));
  await x.f('_objc_msgSend_stret', at, tab, x.sel('titlePositionAdjustment'));
  assert.deepEqual([floatFromBits(x.read(at)), floatFromBits(x.read(at + 4))], [1,2]);
  const tabs = await make('UITabBar');
  await x.send(tabs,'setItems:',await v.array([tab]));
  assert.deepEqual(await v.list(await x.send(tabs,'items')), [tab]);
  const navigation = await x.send(await x.send(x.cls('UINavigationController'),'alloc'),'initWithRootViewController:',await make('UIViewController'));
  assert.equal(await x.send(navigation,'isToolbarHidden'), 1);
  const toolbar = await x.send(navigation,'toolbar');
  assert.ok(toolbar);
  assert.equal(await x.send(navigation,'toolbar'), toolbar);
});
