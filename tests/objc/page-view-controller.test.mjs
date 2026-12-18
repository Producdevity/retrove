import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Pc = {Before: 0x7000, After: 0x7010, Will: 0x7020, Did: 0x7030, Count: 0x7040, Index: 0x7050};
const Style = {Curl: 0, Scroll: 1};

async function setup(t, style = Style.Scroll) {
  const log = [], order = [];
  let x, v;
  x = await fixture(t, async (pc, args) => {
    if (pc === Pc.Before) return order[order.indexOf(args[3]) - 1] ?? 0;
    if (pc === Pc.After) return order[order.indexOf(args[3]) + 1] ?? 0;
    if (pc === Pc.Will) log.push(['will', await x.send(args[3], 'count')]);
    if (pc === Pc.Did) log.push(['did', args[3], args[5]]);
    if (pc === Pc.Count) return 3;
    if (pc === Pc.Index) return 1;
    return 0;
  });
  v = guestValues(x);
  const source = x.instance('PageSource', [
    ['pageViewController:viewControllerBeforeViewController:', Pc.Before], ['pageViewController:viewControllerAfterViewController:', Pc.After],
    ['pageViewController:willTransitionToViewControllers:', Pc.Will],
    ['pageViewController:didFinishAnimating:previousViewControllers:transitionCompleted:', Pc.Did],
    ['presentationCountForPageViewController:', Pc.Count], ['presentationIndexForPageViewController:', Pc.Index],
  ]);
  x.install({__objc_classlist: [source]});
  for (let i = 0; i < 3; i++) order.push(await x.send(x.cls('UIViewController'), 'new'));
  const controller = await x.send(await x.send(x.cls('UIPageViewController'), 'alloc'), 'initWithTransitionStyle:navigationOrientation:options:', style, 0, 0);
  const owner = await x.send(source, 'new');
  await x.send(controller, 'setDataSource:', owner);
  await x.send(controller, 'setDelegate:', owner);
  const set = async (page, animated = 0, direction = 0) =>
    x.send(controller, 'setViewControllers:direction:animated:completion:', await v.array([page]), direction, animated, 0);
  const current = async () => x.send(await x.send(controller, 'viewControllers'), 'objectAtIndex:', 0);
  const scrollView = async () => x.send(await x.send(await x.send(controller, 'view'), 'subviews'), 'objectAtIndex:', 0);
  return {x, v, controller, pages: order, log, set, current, scrollView};
}

test('the current page and its neighbours are laid out side by side in a paging scroll view', async t => {
  const {x, controller, pages, set, current, scrollView} = await setup(t);
  await set(pages[1]);
  assert.equal(await current(), pages[1]);
  assert.equal(await x.send(pages[1], 'parentViewController'), controller);
  assert.equal(await x.send(pages[0], 'parentViewController'), 0);
  const scroll = await scrollView();
  assert.equal(await x.send(await x.send(scroll, 'subviews'), 'count'), 3);
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, scroll, x.sel('contentSize'));
  assert.equal(floatFromBits(x.read(at)), 960);
  await x.f('_objc_msgSend_stret', at, scroll, x.sel('contentOffset'));
  assert.equal(floatFromBits(x.read(at)), 320);
});

test('a page change by dragging tells the delegate before and after', async t => {
  const {x, controller, pages, set, current, scrollView, log} = await setup(t);
  await set(pages[1]);
  const scroll = await scrollView();
  await x.send(scroll, 'setContentOffset:animated:', ...[640, 0].map(floatBits), 0);
  assert.deepEqual(log, [['will', 1]]);
  await x.send(controller, 'scrollViewDidEndDecelerating:', scroll);
  assert.equal(await current(), pages[2]);
  assert.deepEqual(log[1], ['did', 1, 1]);
  assert.equal(await x.send(pages[2], 'parentViewController'), controller);
  assert.equal(await x.send(pages[1], 'parentViewController'), 0);
});

test('a drag that returns to the page reports an incomplete transition', async t => {
  const {x, controller, pages, set, current, scrollView, log} = await setup(t);
  await set(pages[1]);
  const scroll = await scrollView();
  await x.send(scroll, 'setContentOffset:animated:', ...[400, 0].map(floatBits), 0);
  await x.send(scroll, 'setContentOffset:animated:', ...[320, 0].map(floatBits), 0);
  await x.send(controller, 'scrollViewDidEndDecelerating:', scroll);
  assert.equal(await current(), pages[1]);
  assert.deepEqual(log.map(entry => entry[0]), ['will', 'did']);
  assert.equal(log[1][2], 0);
});

test('an animated change slides to the new page and finishes when the animation ends', async t => {
  const {x, controller, pages, set, current, scrollView} = await setup(t);
  await x.send(controller, 'view');
  await set(pages[0]);
  await set(pages[1], 1, 0);
  assert.equal(await current(), pages[0]);
  await x.send(controller, 'scrollViewDidEndScrollingAnimation:', await scrollView());
  assert.equal(await current(), pages[1]);
  assert.equal(await x.send(await x.send(await scrollView(), 'subviews'), 'count'), 3);
});

test('the scroll style shows the data source presentation as a page control', async t => {
  const {x, controller, pages, set} = await setup(t);
  await set(pages[1]);
  const view = await x.send(controller, 'view'), control = await x.send(await x.send(view, 'subviews'), 'lastObject');
  assert.equal(x.read(control), x.cls('UIPageControl'));
  assert.equal(await x.send(control, 'numberOfPages'), 3);
  assert.equal(await x.send(control, 'currentPage'), 1);
});

test('page counts other than one and two-page spreads are refused', async t => {
  const {x, v, controller, pages} = await setup(t);
  await assert.rejects(async () => x.send(controller, 'setViewControllers:direction:animated:completion:', await v.array([pages[0], pages[1]]), 0, 0, 0),
    /number of view controllers provided \(2\) doesn't match the number required \(1\)/);
  const options = await x.send(x.cls('NSDictionary'), 'dictionaryWithObject:forKey:', await v.number(2), await v.str('UIPageViewControllerOptionSpineLocationKey'));
  await assert.rejects(async () => x.send(await x.send(x.cls('UIPageViewController'), 'alloc'), 'initWithTransitionStyle:navigationOrientation:options:', Style.Curl, 0, options),
    /not supported/);
});
