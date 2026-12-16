import {test} from 'vite-plus/test';
import {readString} from '../../src/runtime/memory/guest-memory.ts';
import assert from 'node:assert/strict';
import {measuringDocument} from './canvas.mjs';
import {fixture} from './fixture.mjs';
import {doubleBits, floatBits, floatFromBits} from '../../src/runtime/ios/abi/scalars.ts';

const Guest = {Can: 0x7000, Fits: 0x7010, Tick: 0x7020};
const bits = values => values.map(floatBits);
const rect = async (x, self, selector) => {
  const at = x.heap.zero(16);
  await x.f('_objc_msgSend_stret', at, self, x.sel(selector));
  return [0, 4, 8, 12].map(offset => floatFromBits(x.read(at + offset)));
};
const make = async (x, cls, frame = [0, 0, 100, 50]) =>
  x.send(await x.send(typeof cls === 'string' ? x.cls(cls) : cls, 'alloc'), 'initWithFrame:', ...bits(frame));

test('only a responder that accepts it becomes the first responder, and one at a time', async t => {
  const x = await fixture(t, pc => (pc === Guest.Can ? 1 : 0));
  const custom = x.instance('Shaker', [['canBecomeFirstResponder', Guest.Can]], [], x.cls('UIView'));
  x.install({__objc_classlist: [custom]});
  const plain = await make(x, 'UIView'), first = await make(x, custom), second = await make(x, custom);
  assert.equal(await x.send(plain, 'becomeFirstResponder'), 0);
  assert.equal(await x.send(first, 'becomeFirstResponder'), 1);
  assert.equal(await x.send(second, 'becomeFirstResponder'), 1);
  assert.deepEqual([await x.send(first, 'isFirstResponder'), await x.send(second, 'isFirstResponder')], [0, 1]);
  await x.send(second, 'release');
  assert.equal(await x.send(first, 'becomeFirstResponder'), 1);
  assert.equal(await x.send(first, 'resignFirstResponder'), 1);
  assert.equal(await x.send(first, 'isFirstResponder'), 0);
});
test('sizeToFit uses the size a guest class asks for and keeps a plain view as it is', async t => {
  let x;
  x = await fixture(t, (pc, args) => {
    if (pc !== Guest.Fits) return 0;
    x.write(args[0], floatBits(31.5));
    x.write(args[0] + 4, floatBits(12));
    return 0;
  });
  const custom = x.instance('Badge', [['sizeThatFits:', Guest.Fits]], [], x.cls('UIView'));
  x.install({__objc_classlist: [custom]});
  const badge = await make(x, custom, [5, 6, 100, 50]), plain = await make(x, 'UIView', [5, 6, 100, 50]);
  for (const view of [badge, plain]) await x.send(view, 'sizeToFit');
  assert.deepEqual(await rect(x, badge, 'frame'), [5, 6, 32, 12]);
  assert.deepEqual(await rect(x, plain, 'frame'), [5, 6, 100, 50]);
});
test('tints, bar items and layer timing keep what the app sets', async t => {
  const x = await fixture(t), red = await x.send(x.cls('UIColor'), 'redColor');
  for (const self of [await make(x, 'UIView'), await x.send(x.cls('UIBarButtonItem'), 'new')]) {
    await x.send(self, 'setTintColor:', red);
    assert.equal(await x.send(self, 'tintColor'), red);
    await x.send(self, 'release');
  }
  const toolbar = await make(x, 'UIToolbar');
  assert.equal(await x.send(toolbar, 'isTranslucent'), 0);
  await x.send(toolbar, 'setTranslucent:', 1);
  assert.equal(await x.send(toolbar, 'isTranslucent'), 1);
  const bar = await make(x, 'UINavigationBar'), item = await x.send(x.cls('UINavigationItem'), 'new');
  await x.send(bar, 'setItems:', await x.send(x.cls('NSArray'), 'arrayWithObject:', item));
  assert.equal(await x.send(bar, 'topItem'), item);
  await x.send(bar, 'setItems:', 0);
  assert.equal(await x.send(bar, 'topItem'), 0);
  const layer = await x.send(x.cls('CALayer'), 'layer');
  const forwards = await x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string('forwards'));
  const value = BigInt(doubleBits(2.5));
  await x.send(layer, 'setBeginTime:', Number(value & 0xffffffffn), Number(value >> 32n));
  await x.send(layer, 'setFillMode:', forwards);
  assert.equal(await x.send(layer, 'speed'), floatBits(1));
  await x.send(layer, 'setSpeed:', floatBits(0.5));
  assert.equal(await x.send(layer, 'speed'), floatBits(0.5));
  assert.equal(await x.send(layer, 'beginTime'), doubleBits(2.5));
  assert.equal(await x.send(await x.send(layer, 'fillMode'), 'isEqualToString:', forwards), 1);
});
test('a screen makes display links, and web views keep their data detectors', async t => {
  const x = await fixture(t), target = await x.send(x.cls('NSObject'), 'new');
  const link = await x.send(await x.send(x.cls('UIScreen'), 'mainScreen'), 'displayLinkWithTarget:selector:', target, x.sel('tick:'));
  assert.equal(await x.send(link, 'isKindOfClass:', x.cls('CADisplayLink')), 1);
  const web = await make(x, 'UIWebView');
  assert.equal(await x.send(web, 'detectsPhoneNumbers'), 1);
  await x.send(web, 'setDataDetectorTypes:', 3);
  await x.send(web, 'setDetectsPhoneNumbers:', 0);
  assert.equal(await x.send(web, 'dataDetectorTypes'), 2);
});
test('older button and cell properties reach the title label and the cell', async t => {
  const x = await fixture(t), button = await x.send(x.cls('UIButton'), 'buttonWithType:', 0);
  const font = await x.send(x.cls('UIFont'), 'systemFontOfSize:', floatBits(21));
  await x.send(button, 'setFont:', font);
  await x.send(button, 'setLineBreakMode:', 2);
  const label = await x.send(button, 'titleLabel');
  assert.equal(await x.send(label, 'font'), font);
  assert.equal(await x.send(label, 'lineBreakMode'), 2);
  const cell = await x.send(x.cls('UITableViewCell'), 'new');
  await x.send(cell, 'setTarget:', button);
  assert.equal(await x.send(cell, 'target'), button);
});
test('a view resizes its subviews by their autoresizing masks unless told not to', async t => {
  const x = await fixture(t), parent = await make(x, 'UIView', [0, 0, 320, 480]);
  const filling = await make(x, 'UIView', [0, 0, 320, 480]), bar = await make(x, 'UIView', [0, 436, 320, 44]), fixed = await make(x, 'UIView', [5, 6, 7, 8]);
  const inner = await make(x, 'UIView', [0, 0, 320, 480]);
  await x.send(filling, 'setAutoresizingMask:', 18);
  await x.send(inner, 'setAutoresizingMask:', 18);
  await x.send(bar, 'setAutoresizingMask:', 10);
  await x.send(filling, 'addSubview:', inner);
  for (const child of [filling, bar, fixed]) await x.send(parent, 'addSubview:', child);
  await x.send(parent, 'setFrame:', ...bits([0, 0, 320, 568]));
  assert.deepEqual(await Promise.all([filling, inner, bar, fixed].map(view => rect(x, view, 'frame'))),
    [[0, 0, 320, 568], [0, 0, 320, 568], [0, 524, 320, 44], [5, 6, 7, 8]]);
  await x.send(parent, 'setBounds:', ...bits([0, 0, 480, 320]));
  assert.deepEqual(await rect(x, inner, 'frame'), [0, 0, 480, 320]);
  await x.send(parent, 'setAutoresizesSubviews:', 0);
  await x.send(parent, 'setFrame:', ...bits([0, 0, 100, 100]));
  assert.deepEqual(await rect(x, filling, 'frame'), [0, 0, 480, 320]);
});
test('a nib window marked full screen takes the screen size', async t => {
  let x, fullScreen = 1;
  const Coder = {Bool: 0x7100, Other: 0x7110};
  x = await fixture(t, (pc, args) => pc === Coder.Bool ? fullScreen : 0);
  const cls = x.instance('NibCoder', [['decodeBoolForKey:', Coder.Bool], ...['decodeObjectForKey:', 'containsValueForKey:', 'decodeIntegerForKey:', 'decodeFloatForKey:'].map(name => [name, Coder.Other])], [], x.cls('NSObject'));
  x.install({__objc_classlist: [cls]});
  const coder = await x.send(await x.send(cls, 'alloc'), 'init');
  const decode = async () => rect(x, await x.send(await x.send(x.cls('UIWindow'), 'alloc'), 'initWithCoder:', coder), 'frame');
  assert.deepEqual(await decode(), [0, 0, 320, 480]);
  fullScreen = 0;
  assert.deepEqual(await decode(), [0, 0, 0, 0]);
});
test('nib labels and spinners keep their shadow offset, style and visibility', async t => {
  let x, values = {};
  const Coder = {Contains: 0x7100, Scalar: 0x7110, Object: 0x7120};
  x = await fixture(t, async (pc, args) => {
    const value = values[readString(x.cpu, await x.send(args[2], 'UTF8String'))];
    return pc === Coder.Contains ? Number(value !== undefined) : value ?? 0;
  });
  const cls = x.instance('NibCoder', [['containsValueForKey:', Coder.Contains], ['decodeObjectForKey:', Coder.Object], ...['decodeBoolForKey:', 'decodeIntegerForKey:', 'decodeFloatForKey:'].map(name => [name, Coder.Scalar])], [], x.cls('NSObject'));
  x.install({__objc_classlist: [cls]});
  const coder = await x.send(await x.send(cls, 'alloc'), 'init');
  const decode = async name => x.send(await x.send(x.cls(name), 'alloc'), 'initWithCoder:', coder);
  values = {UIShadowOffset: await x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string('{1, -2}'))};
  const at = x.heap.zero(8);
  await x.f('_objc_msgSend_stret', at, await decode('UILabel'), x.sel('shadowOffset'));
  assert.deepEqual([x.read(at), x.read(at + 4)], bits([1, -2]));
  values = {UIActivityIndicatorViewStyle: 1, UIHidesWhenStopped: 0};
  const shown = await decode('UIActivityIndicatorView');
  assert.equal(await x.send(shown, 'activityIndicatorViewStyle'), 1);
  assert.equal(await x.send(shown, 'isHidden'), 0);
  values = {UIHidesWhenStopped: 1};
  assert.equal(await x.send(await decode('UIActivityIndicatorView'), 'isHidden'), 1);
});
test('a button places its title by its alignment and measures it again after a font change', async t => {
  const x = await fixture(t, undefined, undefined, {mediaHost:{ownerDocument:measuringDocument()}}), button = await make(x, 'UIButton', [0, 0, 200, 40]);
  await x.send(button, 'setTitle:forState:', await x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string('Play')), 0);
  const label = await x.send(button, 'titleLabel');
  const place = async () => { await x.send(button, 'layoutSubviews'); return rect(x, label, 'frame'); };
  const [left, , width] = await place();
  assert.ok(width > 0 && width < 200);
  assert.ok(Math.abs(left + width / 2 - 100) <= 0.5);
  await x.send(button, 'setContentHorizontalAlignment:', 1);
  assert.equal((await place())[0], 0);
  await x.send(button, 'setContentHorizontalAlignment:', 2);
  const end = await place();
  assert.ok(Math.abs(end[0] + end[2] - 200) < 0.01);
});
