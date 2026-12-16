import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {floatBits, doubleBits} from '../../src/runtime/ios/abi/scalars.ts';

const UTF8 = 0x08000100, UTF16 = 0x0100, NUMERIC = 64, CASELESS = 1;
async function setup(t) {
  const x = await fixture(t);
  return {...x, ...guestValues(x)};
}

test('CFMutableString appends and trims in place, and copies stay independent', async t => {
  const x = await setup(t), string = await x.f('_CFStringCreateMutable',0,0);
  await x.f('_CFStringAppend',string,await x.str('  ghost '));
  const copy = await x.f('_CFStringCreateMutableCopy',0,0,string);
  await x.f('_CFStringTrimWhitespace',string);
  assert.equal(await x.text(string), 'ghost');
  assert.equal(await x.text(copy), '  ghost ');
  assert.equal(await x.f('_CFStringGetLength',copy), 8);
  for (const pointer of [string, copy]) await x.f('_CFRelease',pointer);
  assert.equal(x.heap.live.has(copy), false);
});
test('CFString comparison honors its flags, and substrings refuse a range outside the text', async t => {
  const x = await setup(t), compare = async (a, b, flags) => x.f('_CFStringCompare',await x.str(a),await x.str(b),flags);
  assert.deepEqual([await compare('a','b',0), await compare('b','a',0), await compare('A','a',CASELESS)], [-1, 1, 0]);
  assert.deepEqual([await compare('level10','level9',0), await compare('level10','level9',NUMERIC)], [-1, 1]);
  const text = await x.str('angrybirds');
  assert.equal(await x.f('_CFStringHasPrefix',text,await x.str('angry')), 1);
  assert.equal(await x.f('_CFStringHasSuffix',text,await x.str('angry')), 0);
  assert.equal(await x.text(await x.f('_CFStringCreateWithSubstring',0,text,5,5)), 'birds');
  assert.throws(() => x.f('_CFStringCreateWithSubstring',0,text,5,6), /range/i);
  assert.equal(await x.f('_CFStringGetMaximumSizeForEncoding',10,UTF8), 30);
  assert.equal(await x.f('_CFStringGetMaximumSizeForEncoding',10,UTF16), 20);
});
test('CFNumberGetType reports the stored type and widens unsigned values', async t => {
  const x = await setup(t), number = (selector, ...args) => x.send(x.cls('NSNumber'),selector,...args);
  const type = async (...args) => x.f('_CFNumberGetType',await number(...args));
  const double = doubleBits(1.5);
  assert.equal(await type('numberWithInt:',4), 3);
  assert.equal(await type('numberWithUnsignedInt:',4), 4);
  assert.equal(await type('numberWithBool:',1), 7);
  assert.equal(await type('numberWithFloat:',floatBits(1.5)), 5);
  assert.equal(await type('numberWithDouble:',Number(double & 0xffffffffn),Number(double >> 32n)), 6);
});
test('CFArray empties, and a dictionary lookup writes only a value that exists', async t => {
  const x = await setup(t), key = await x.str('lives'), value = await x.number(3), out = x.heap.zero(4);
  const array = await x.array([value, key]);
  await x.f('_CFArrayRemoveAllValues',array);
  assert.equal(await x.f('_CFArrayGetCount',array), 0);
  const dictionary = await x.send(x.cls('NSMutableDictionary'),'dictionary');
  await x.send(dictionary,'setObject:forKey:',value,key);
  assert.equal(await x.f('_CFDictionaryGetValueIfPresent',dictionary,key,out), 1);
  assert.equal(x.read(out), value);
  x.write(out, 73);
  assert.equal(await x.f('_CFDictionaryGetValueIfPresent',dictionary,await x.str('none'),out), 0);
  assert.equal(x.read(out), 73);
});
test('class_getIvarLayout returns the layout string of the class', async t => {
  const x = await setup(t), cls = x.instance('Holder', []), layout = x.heap.string('\x01\x02');
  x.write(x.read(cls + 16) + 12, layout);
  x.install({'__objc_classlist':[cls]});
  assert.equal(x.f('_class_getIvarLayout',cls), layout);
  assert.equal(x.f('_class_getIvarLayout',0), 0);
});
test('UIActionSheet keeps its titles and button indices', async t => {
  const x = await setup(t), sheet = await x.send(x.cls('UIActionSheet'),'alloc');
  const [title, cancel, destroy, other] = await Promise.all(['Quit?','Stay','Erase','Save'].map(x.str));
  assert.equal(await x.send(sheet,'initWithTitle:delegate:cancelButtonTitle:destructiveButtonTitle:otherButtonTitles:',title,0,cancel,destroy,other,0), sheet);
  assert.equal(await x.text(await x.send(sheet,'title')), 'Quit?');
  assert.equal(await x.send(sheet,'numberOfButtons'), 3);
  const named = async selector => x.text(await x.send(sheet,'buttonTitleAtIndex:',await x.send(sheet,selector)));
  assert.equal(await named('destructiveButtonIndex'), 'Erase');
  assert.equal(await named('cancelButtonIndex'), 'Stay');
  assert.equal(await named('firstOtherButtonIndex'), 'Save');
  assert.equal(await x.send(sheet,'isVisible'), 0);
  await x.send(sheet,'release');
  assert.equal(x.heap.live.has(sheet), false);
});
test('an animation group holds its animations', async t => {
  const x = await setup(t), group = await x.send(x.cls('CAAnimationGroup'),'animation');
  const spin = await x.send(x.cls('CABasicAnimation'),'animationWithKeyPath:',await x.str('opacity'));
  await x.send(group,'setAnimations:',await x.array([spin]));
  assert.deepEqual(await x.list(await x.send(group,'animations')), [spin]);
  const half = doubleBits(0.5);
  await x.send(spin,'setBeginTime:',Number(half & 0xffffffffn),Number(half >> 32n));
  assert.equal(await x.send(spin,'beginTime'), half);
});
