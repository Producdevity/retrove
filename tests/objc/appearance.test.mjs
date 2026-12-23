import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {serviceApp} from './service-app.mjs';
import {floatBits} from '../../src/runtime/ios/abi/scalars.ts';

async function app(t) {
  const x = await serviceApp(t, []), window = await x.make('UIWindow');
  await x.send(window, 'makeKeyAndVisible');
  const color = name => x.send(x.cls('UIColor'), name);
  return {...x, window, red: await color('redColor'), blue: await color('blueColor')};
}
test('views take the appearance of their class as they enter a window', async t => {
  const x = await app(t), proxy = await x.send(x.cls('UILabel'), 'appearance');
  await x.send(proxy, 'setTextColor:', x.red);
  await x.send(proxy, 'setAlpha:', floatBits(0.5));
  assert.equal(await x.send(proxy, 'textColor'), x.red);
  const label = await x.make('UILabel'), other = await x.make('UIView');
  assert.notEqual(await x.send(label, 'textColor'), x.red);
  await x.send(x.window, 'addSubview:', label);
  await x.send(x.window, 'addSubview:', other);
  assert.equal(await x.send(label, 'textColor'), x.red);
  assert.equal(await x.send(label, 'alpha'), floatBits(0.5));
  assert.equal(await x.send(other, 'alpha'), floatBits(1));
});
test('what an app sets on a view itself wins', async t => {
  const x = await app(t);
  await x.send(await x.send(x.cls('UILabel'), 'appearance'), 'setTextColor:', x.red);
  const label = await x.make('UILabel');
  await x.send(label, 'setTextColor:', x.blue);
  await x.send(x.window, 'addSubview:', label);
  assert.equal(await x.send(label, 'textColor'), x.blue);
});
test('a contained appearance reaches only views in that container, and wins there', async t => {
  const x = await app(t), label = x.cls('UILabel');
  await x.send(await x.send(label, 'appearanceWhenContainedIn:', x.cls('UIScrollView'), 0), 'setTextColor:', x.blue);
  await x.send(await x.send(label, 'appearance'), 'setTextColor:', x.red);
  const inside = await x.make('UILabel'), outside = await x.make('UILabel'), scroller = await x.make('UIScrollView');
  await x.send(scroller, 'addSubview:', inside);
  await x.send(x.window, 'addSubview:', scroller);
  await x.send(x.window, 'addSubview:', outside);
  assert.equal(await x.send(inside, 'textColor'), x.blue);
  assert.equal(await x.send(outside, 'textColor'), x.red);
});
test('bar items take the appearance for their state and metrics', async t => {
  const x = await app(t), proxy = await x.send(x.cls('UIBarButtonItem'), 'appearance');
  const fonts = await x.send(x.cls('NSDictionary'), 'dictionary');
  await x.send(proxy, 'setTitleTextAttributes:forState:', fonts, 0);
  assert.equal(await x.send(proxy, 'titleTextAttributesForState:', 0), fonts);
  assert.equal(await x.send(proxy, 'titleTextAttributesForState:', 1), 0);
  const bar = await x.make('UIToolbar'), item = await x.make('UIBarButtonItem');
  await x.send(x.window, 'addSubview:', bar);
  await x.send(bar, 'setItems:', await x.send(x.cls('NSArray'), 'arrayWithObject:', item));
  assert.equal(await x.send(item, 'titleTextAttributesForState:', 0), fonts);
  assert.equal(await x.send(item, 'titleTextAttributesForState:', 1), 0);
});
test('views that a customized setter adds do not make the setters after it the app\'s own', async t => {
  const x = await app(t), setter = 0x7110, inner = await x.make('UILabel');
  const badge = x.instance('Badge', [['setTextColor:', setter]], [], x.cls('UILabel'));
  x.install({__objc_classlist: [badge]});
  const outer = await x.send(await x.send(badge, 'alloc'), 'init'), proxy = await x.send(x.cls('UILabel'), 'appearance');
  x.hooks.set(setter, async () => { await x.send(outer, 'addSubview:', inner); });
  await x.send(proxy, 'setTextColor:', x.red);
  await x.send(proxy, 'setShadowColor:', x.red);
  await x.send(x.window, 'addSubview:', outer);
  assert.deepEqual([await x.send(inner, 'shadowColor'), await x.send(outer, 'shadowColor')], [x.red, x.red]);
  await x.send(proxy, 'setShadowColor:', x.blue);
  await x.send(outer, 'removeFromSuperview');
  await x.send(x.window, 'addSubview:', outer);
  assert.equal(await x.send(outer, 'shadowColor'), x.blue);
});
test('a customized setter the app implements itself runs', async t => {
  const x = await app(t), setter = 0x7120, seen = [];
  const gauge = x.instance('Gauge', [['setNeedle:', setter, 'v12@0:4@8']], [], x.cls('UIView'));
  x.install({__objc_classlist: [gauge]});
  x.hooks.set(setter, ([self, , value]) => { seen.push([self, value]); });
  await x.send(await x.send(gauge, 'appearance'), 'setNeedle:', x.red);
  const styled = await x.send(await x.send(gauge, 'alloc'), 'init'), own = await x.send(await x.send(gauge, 'alloc'), 'init');
  await x.send(own, 'setNeedle:', x.blue);
  for (const view of [styled, own]) await x.send(x.window, 'addSubview:', view);
  // The app's own call of its setter goes on in guest code, which this fixture does not run.
  assert.deepEqual(seen, [[styled, x.red]]);
});
