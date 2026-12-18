import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {HitTest:0x7000, Selected:0x7010, May:0x7020, Received:0x7030, Cancelled:0x7040};
const bits = values => values.map(floatBits);
async function setup(t, call, options, page) {
  const x = await fixture(t, call, new Map(), options, page), v = guestValues(x);
  const view = async (name, frame) => x.send(await x.send(typeof name === 'string' ? x.cls(name) : name,'alloc'),'initWithFrame:',...bits(frame));
  const rect = async (self, selector, ...args) => {
    const at = x.heap.zero(16);
    await x.f('_objc_msgSend_stret',at,self,x.sel(selector),...args);
    return [0,4,8,12].map(offset => floatFromBits(x.read(at + offset)));
  };
  return {x, v, view, rect};
}

test('hit testing finds the deepest visible view and follows a guest override', async t => {
  let answer = 0;
  const {x, view} = await setup(t, (pc, args) => pc === Guest.HitTest ? (args[2] === floatBits(5) ? answer : 0) : 0);
  const parent = await view('UIView',[0,0,100,100]), child = await view('UIView',[10,10,50,50]);
  await x.send(parent,'addSubview:',child);
  const hit = (px, py) => x.send(parent,'hitTest:withEvent:',...bits([px,py]),0);
  assert.deepEqual([await hit(20,20), await hit(80,80), await hit(120,20)], [child, parent, 0]);
  assert.equal(await x.send(child,'pointInside:withEvent:',...bits([49,0]),0), 1);
  assert.equal(await x.send(child,'pointInside:withEvent:',...bits([50,0]),0), 0);
  await x.send(child,'setUserInteractionEnabled:',0);
  assert.equal(await hit(20,20), parent);
  const custom = x.instance('HitView',[['hitTest:withEvent:',Guest.HitTest]],[],x.cls('UIView'));
  x.install({'__objc_classlist':[custom]});
  const overlay = await view(custom,[10,10,50,50]);
  await x.send(parent,'addSubview:',overlay);
  answer = overlay;
  assert.equal(await hit(15,15), overlay);
  assert.equal(await hit(16,16), parent);
});
test('a progress view clamps and keeps its progress', async t => {
  const {x} = await setup(t);
  const bar = await x.send(await x.send(x.cls('UIProgressView'),'alloc'),'initWithProgressViewStyle:',1);
  assert.equal(await x.send(bar,'progressViewStyle'), 1);
  await x.send(bar,'setProgress:',floatBits(0.25));
  assert.equal(await x.send(bar,'progress'), floatBits(0.25));
  await x.send(bar,'setProgress:animated:',floatBits(4),1);
  assert.equal(await x.send(bar,'progress'), floatBits(1));
  await x.send(bar,'release');
  assert.equal(x.heap.live.has(bar), false);
});
test('a tab bar controller shows one controller at a time and owns them', async t => {
  const {x, v, rect} = await setup(t);
  const make = name => x.send(x.cls(name),'new');
  const tabs = await make('UITabBarController'), first = await make('UIViewController'), second = await make('UIViewController');
  assert.equal(await x.send(tabs,'selectedIndex'), 0x7fffffff);
  await x.send(first,'setTitle:',await v.str('Play'));
  assert.equal(await v.text(await x.send(await x.send(first,'tabBarItem'),'title')), 'Play');
  await x.send(tabs,'setViewControllers:',await v.array([first,second]));
  assert.deepEqual(await v.list(await x.send(tabs,'viewControllers')), [first,second]);
  assert.equal(await x.send(second,'tabBarController'), tabs);
  const container = await x.send(tabs,'view');
  assert.equal(await x.send(await x.send(first,'view'),'superview'), container);
  await x.send(tabs,'setSelectedIndex:',1);
  assert.equal(await x.send(tabs,'selectedViewController'), second);
  assert.equal(await x.send(await x.send(first,'view'),'superview'), 0);
  assert.equal(await x.send(await x.send(second,'view'),'superview'), container);
  await x.send(tabs,'setSelectedViewController:',first);
  assert.equal(await x.send(tabs,'selectedIndex'), 0);
  assert.equal((await rect(await x.send(tabs,'tabBar'),'frame'))[3], 49);
  const references = await x.send(second,'retainCount');
  await x.send(tabs,'setViewControllers:animated:',await v.array([first]),0);
  assert.equal(await x.send(second,'retainCount') < references + 1, true);
  assert.equal(await x.send(second,'tabBarController'), 0);
});
test('a photo picker has no sources and a popover refuses to exist on an iPhone', async t => {
  const {x} = await setup(t);
  for (const source of [0,1,2]) assert.equal(await x.send(x.cls('UIImagePickerController'),'isSourceTypeAvailable:',source), 0);
  const picker = await x.send(x.cls('UIImagePickerController'),'new');
  await x.send(picker,'setAllowsEditing:',1);
  assert.equal(await x.send(picker,'allowsEditing'), 1);
  const popover = await x.send(x.cls('UIPopoverController'),'alloc');
  await assert.rejects(async () => x.send(popover,'initWithContentViewController:',picker), /NSInvalidArgumentException/);
});
test('the visible part of a layer is what its clipping ancestors leave', async t => {
  const {x, view, rect} = await setup(t);
  const window = await view('UIWindow',[0,0,100,100]), clip = await view('UIView',[10,10,40,40]), inner = await view('UIView',[-5,20,100,100]);
  await x.send(window,'addSubview:',clip);
  await x.send(clip,'addSubview:',inner);
  const layer = await x.send(inner,'layer');
  assert.deepEqual(await rect(layer,'visibleRect'), [0,0,95,70]);
  await x.send(clip,'setClipsToBounds:',1);
  assert.deepEqual(await rect(layer,'visibleRect'), [5,0,40,20]);
});
test('accessibility values are copied into the object and released with it', async t => {
  const {x, v} = await setup(t);
  const owner = await x.send(x.cls('NSObject'),'new'), label = await x.send(await x.send(x.cls('NSObject'),'alloc'),'init');
  await x.send(owner,'setAccessibilityLabel:',label);
  await x.send(owner,'setIsAccessibilityElement:',1);
  assert.equal(await x.send(owner,'accessibilityLabel'), label);
  assert.equal(await x.send(owner,'isAccessibilityElement'), 1);
  assert.equal(await x.send(label,'retainCount'), 2);
  await x.send(owner,'release');
  assert.equal(await x.send(label,'retainCount'), 1);
  assert.equal(await v.text(await v.str('ok')), 'ok');
});
test('geometry strings round trip and malformed ones read as zero', async t => {
  const {x, v} = await setup(t);
  assert.equal(await v.text(await x.f('_NSStringFromCGRect',...bits([1,2.5,3,4]))), '{{1, 2.5}, {3, 4}}');
  const read = async (name, value, count) => {
    const at = x.heap.zero(24);
    await x.f(name,at,await v.str(value));
    return Array.from({length:count},(_, index) => floatFromBits(x.read(at + index * 4)));
  };
  assert.deepEqual(await read('_CGRectFromString','{{1,2},{3,4.5}}',4), [1,2,3,4.5]);
  assert.deepEqual(await read('_CGPointFromString','nonsense',2), [0,0]);
});
test('range functions, user names and NSLogv', async t => {
  const {x, v} = await setup(t);
  assert.equal(await v.text(await x.f('_NSStringFromRange',3,7)), '{3, 7}');
  const range = async (name, ...args) => {
    const at = x.heap.zero(8);
    await x.f(name, at, ...args);
    return [x.read(at), x.read(at + 4)];
  };
  assert.deepEqual(await range('_NSRangeFromString', await v.str('{12, 5}')), [12, 5]);
  assert.deepEqual(await range('_NSRangeFromString', await v.str('x8')), [8, 0]);
  assert.deepEqual(await range('_NSUnionRange', 2, 3, 10, 4), [2, 12]);
  assert.deepEqual(await range('_NSIntersectionRange', 2, 10, 8, 10), [8, 4]);
  assert.deepEqual(await range('_NSIntersectionRange', 2, 3, 8, 10), [0, 0]);
  assert.equal(await v.text(await x.f('_NSUserName')), 'mobile');
  assert.equal(await v.text(await x.f('_NSFullUserName')), 'Mobile User');
  assert.equal(await v.text(await x.f('_NSHomeDirectoryForUser', 0)), '/');
  assert.equal(await x.f('_NSHomeDirectoryForUser', await v.str('root')), 0);
  const list = x.heap.zero(8);
  x.write(list, 42);
  await x.f('_NSLogv', await v.str('answer %d'), list);
});
test('aspect-fit rects and text alignment conversions', async t => {
  const {x} = await setup(t);
  const fit = async (...floats) => {
    const at = x.heap.zero(16);
    await x.f('_AVMakeRectWithAspectRatioInsideRect', at, ...bits(floats));
    return Array.from({length:4}, (_, index) => floatFromBits(x.read(at + index * 4)));
  };
  assert.deepEqual(await fit(16, 9, 0, 0, 320, 480), [0, 150, 320, 180]);
  assert.deepEqual(await fit(1, 2, 10, 20, 100, 100), [35, 20, 50, 100]);
  const to = [];
  for (const value of [0, 1, 2, 3, 4]) to.push(await x.f('_NSTextAlignmentToCTTextAlignment', value));
  assert.deepEqual(to, [0, 2, 1, 3, 4]);
  assert.equal(await x.f('_NSTextAlignmentFromCTTextAlignment', 1), 2);
});
test('fonts and device answers match an iPhone', async t => {
  const {x} = await setup(t), font = x.cls('UIFont'), device = await x.send(x.cls('UIDevice'),'currentDevice');
  assert.deepEqual([await x.send(font,'labelFontSize'), await x.send(font,'systemFontSize')], bits([17,14]));
  await x.send(device,'setProximityMonitoringEnabled:',1);
  assert.deepEqual([await x.send(device,'isMultitaskingSupported'), await x.send(device,'isProximityMonitoringEnabled')], [1,0]);
});
