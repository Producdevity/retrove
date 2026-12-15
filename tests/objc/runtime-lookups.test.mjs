import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {doubleFromBits} from '../../src/runtime/ios/abi/scalars.ts';
import {readString} from '../../src/runtime/memory/guest-memory.ts';

const UTF8 = 0x08000100, UTF16 = 0x0100;
test('object_getIvar and object_setIvar use the ivar offset, and indexed ivars follow the instance', async t => {
  const x = await fixture(t), cls = x.instance('Holder', []);
  x.install({'__objc_classlist':[cls]});
  const offset = x.heap.zero(4), ivar = x.heap.zero(20), object = x.heap.zero(16);
  x.write(offset, 8); x.write(ivar, offset); x.write(object, cls);
  x.f('_object_setIvar', object, ivar, 0xcafe);
  assert.equal(x.read(object + 8), 0xcafe);
  assert.equal(x.f('_object_getIvar', object, ivar), 0xcafe);
  assert.equal(x.f('_object_getIvar', 0, ivar), 0);
  assert.equal(x.f('_object_getIndexedIvars', object), object + 4);
});
test('class lookups return metaclasses and refuse a required class that is missing', async t => {
  const x = await fixture(t), name = value => x.heap.string(value);
  assert.equal(x.f('_objc_getMetaClass', name('NSString')), x.read(x.cls('NSString')));
  assert.equal(x.f('_objc_getMetaClass', name('Nowhere')), 0);
  assert.equal(x.f('_objc_getRequiredClass', name('NSString')), x.cls('NSString'));
  assert.throws(() => x.f('_objc_getRequiredClass', name('Nowhere')), /Nowhere/);
});
test('CFStringGetCStringPtr returns ASCII text and NULL where the caller must copy', async t => {
  const x = await fixture(t), string = value => x.send(x.cls('NSString'), 'stringWithUTF8String:', x.heap.string(value));
  assert.equal(readString(x.cpu, x.f('_CFStringGetCStringPtr', await string('ghost'), UTF8)), 'ghost');
  assert.equal(x.f('_CFStringGetCStringPtr', await string('ghost'), UTF16), 0);
  assert.equal(x.f('_CFStringGetCStringPtr', await string('café'), UTF8), 0);
});
test('framework version constants are those of iOS 7.1', async t => {
  const x = await fixture(t), double = name => { const at = x.objc.resolveData(name); return doubleFromBits(x.read(at), x.read(at + 4)); };
  assert.equal(double('_kCFCoreFoundationVersionNumber'), 847.24);
  assert.equal(double('_NSFoundationVersionNumber'), 1047.25);
});
test('UIImage initWithCGImage: keeps the image and releases the placeholder', async t => {
  const x = await fixture(t);
  x.objc.attachCoreGraphics({pixels:() => ({width:64,height:32}), retain:() => {}, release:() => {}});
  const placeholder = await x.send(x.cls('UIImage'), 'alloc'), init = x.sel('initWithCGImage:');
  const image = await x.f('_objc_msgSend', placeholder, init, 1);
  assert.equal(x.heap.live.has(placeholder), false);
  assert.ok(x.heap.live.has(image));
  assert.equal(await x.send(image, 'CGImage'), 1);
});
